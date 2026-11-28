import type { api } from '@skating/convex/api';
import type { RunLiveness, RunLivenessInput } from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { historyWhen } from '../../shell/consoleTime';
import { CORE_RULE, headBadge, type LivenessRule, type RunTone } from '../corpus/runModel';
import { AFTER_WORDS as W } from './commandWords';

/**
 * **What *Afterwards on Convex* draws** (board 6.2, B01-8d-1, D353) — the view-model between
 * `machineryEnrichment.afterwards` and the three lines, the one place the web reads that shape.
 * Three status lines and no button (the founder's fork 2 (c); 8c's fork 1 (a) for the walk):
 *
 * - **Weather cells**: synced after this load, asked and waiting, not asked (and why), or not needed
 *   for this kind of run — each with its time.
 * - **Catalog coverage**: when last measured, and the laptop command to copy.
 * - **Region stats**: its newest run's state — re-read on the page's clock (`now`), as every run on
 *   these pages is — and when, the states it wrote, and the command to copy.
 *
 * The read answers on Machinery's ten-minute clock (`readAt`); a running recompute's quiet time is
 * the read's, so it is carried forward to `now` by core's own rule (the last beat is `readAt −
 * quietMs`), and a recompute goes late or stalled on the second it does.
 */

export type AfterwardsView = FunctionReturnType<typeof api.machineryEnrichment.afterwards>;
/**
 * The newest recompute, with the inputs core's rule reads (the server's half of this PR adds
 * `livenessInputs`, 8a's list-row shape: `null` once the run is closed or marked). Read loosely here
 * so the page builds before and after that field lands.
 */
type LastRun = NonNullable<AfterwardsView['regionStats']['lastRun']> & {
  livenessInputs?: { self: RunLivenessInput } | null;
};

/** One status line: its words, their tone, and a quieter line under them. */
export type AfterLine = { words: string; tone: RunTone | 'dim'; sub: string | null };

export type AfterwardsModel = {
  cells: AfterLine & { state: AfterwardsView['cells']['state'] };
  catalog: AfterLine & { command: string };
  regionStats: AfterLine & { command: string; state: RunLiveness['state'] | 'never' };
};

/** The region stats run's liveness at `now`, from the read's verdict at `readAt`. */
export function regionStatsLiveness(
  run: LastRun,
  readAt: number,
  now: number,
  rule: LivenessRule = CORE_RULE,
): RunLiveness {
  // The inputs the read sends, re-read by core's rule on the page's clock (as every run row is).
  if (run.livenessInputs != null) return rule(run.livenessInputs.self, Math.max(now, readAt));
  // Without them, the beat the read's verdict implies: `readAt − quietMs`.
  const l = run.liveness;
  if (
    run.status !== 'running' ||
    (l.state !== 'running' && l.state !== 'late' && l.state !== 'stalled' && l.state !== 'waiting')
  ) {
    return l;
  }
  return rule(
    {
      kind: 'region_stats',
      status: 'running',
      progressAt: readAt - l.quietMs,
      ...(l.waitUntil !== null && { stallWaitUntil: l.waitUntil }),
    },
    Math.max(now, readAt),
  );
}

function cellsLine(
  cells: AfterwardsView['cells'] | 'open',
  now: number,
  timeZone: string | undefined,
): AfterwardsModel['cells'] {
  // A run still open has asked nothing yet: it asks when it closes (and isn't read until then).
  if (cells === 'open' || (cells.state === 'notAsked' && cells.why === null)) {
    return { state: 'notAsked', words: W.asksAtClose, tone: 'dim', sub: null };
  }
  const when = (at: number | null) => (at === null ? null : historyWhen(at, now, timeZone));
  switch (cells.state) {
    case 'synced':
      return { state: cells.state, words: W.synced, tone: 'quiet', sub: when(cells.completedAt) };
    case 'waiting':
      return {
        state: cells.state,
        words: W.waiting,
        tone: 'warn',
        sub:
          cells.requestedAt === null
            ? null
            : W.asked(historyWhen(cells.requestedAt, now, timeZone)),
      };
    case 'notAsked':
      return {
        state: cells.state,
        words: cells.why === 'failed' ? W.notAskedFailed : W.notAskedNothing,
        tone: 'dim',
        sub: W.weekly,
      };
    case 'notInvalidating':
      return {
        state: cells.state,
        words: W.notNeeded,
        tone: 'dim',
        sub:
          cells.completedAt === null
            ? W.noWalk
            : W.lastWalk(historyWhen(cells.completedAt, now, timeZone)),
      };
  }
}

function regionLine(
  rs: AfterwardsView['regionStats'],
  readAt: number,
  now: number,
  timeZone: string | undefined,
  rule: LivenessRule,
): AfterwardsModel['regionStats'] {
  const run = rs.lastRun;
  if (run === null) {
    return { state: 'never', words: W.neverRun, tone: 'dim', sub: null, command: rs.command };
  }
  const liveness = regionStatsLiveness(run, readAt, now, rule);
  const states = run.statesWritten === null ? null : W.states(run.statesWritten);
  if (liveness.state === 'finished') {
    const at = historyWhen(run.finishedAt ?? run.startedAt, now, timeZone);
    return run.status === 'failed'
      ? { state: 'finished', words: W.failed(at), tone: 'bad', sub: states, command: rs.command }
      : {
          state: 'finished',
          words: W.finished(at),
          tone: 'quiet',
          sub: states,
          command: rs.command,
        };
  }
  const badge = headBadge(liveness, run.status, null, timeZone);
  return {
    state: liveness.state,
    words: badge.words,
    tone: badge.tone,
    sub: [W.started(historyWhen(run.startedAt, now, timeZone)), states]
      .filter((p) => p !== null)
      .join(' · '),
    command: rs.command,
  };
}

/** The three lines at the page's clock. */
export function afterwardsModel(
  view: AfterwardsView,
  readAt: number,
  now: number,
  timeZone?: string,
  rule: LivenessRule = CORE_RULE,
  /** The run is still open: its cells line is *asks when it closes*, whatever the read says. */
  open = false,
): AfterwardsModel {
  return {
    cells: cellsLine(open ? 'open' : view.cells, now, timeZone),
    catalog: {
      words:
        view.catalog.measuredAt === null
          ? W.neverMeasured
          : W.measured(historyWhen(view.catalog.measuredAt, now, timeZone)),
      tone: view.catalog.measuredAt === null ? 'dim' : 'quiet',
      sub: W.catalogHow,
      command: view.catalog.command,
    },
    regionStats: regionLine(view.regionStats, readAt, now, timeZone, rule),
  };
}
