import type { Id } from '@skating/convex/dataModel';
import { CATALOG_COVERAGE_COMMAND, REGION_STATS_COMMAND } from '@skating/core';
import { at, NOW_STALLED } from '../corpus/runFixtures';
import type { AfterwardsView } from './afterwardsModel';
import { CORE_RULE, type LivenessRule } from './runModel';

/**
 * **`machineryEnrichment.afterwards` in each of its states** — for stories and tests only. Times are
 * board 6.2's day (12 Oct 2026, New York); the read is taken at {@link READ_AT}, ten minutes' clock.
 */

const MIN = 60_000;

/** The read's clock: 14:10, the ten-minute boundary before the board's 14:12. */
export const READ_AT = at(14, 10);
/** The page's clock: the board's. */
export const PAGE_NOW = NOW_STALLED;

const RECOMPUTE_ID = 'runregionstats' as Id<'importRuns'>;

export type CellsCase = 'synced' | 'waiting' | 'notAskedFailed' | 'notAskedNothing' | 'notNeeded';
export type RegionCase = 'never' | 'running' | 'late' | 'stalled' | 'finished' | 'failed';

const CELLS: Record<CellsCase, AfterwardsView['cells']> = {
  synced: { state: 'synced', completedAt: at(13, 52), requestedAt: at(13, 40), why: null },
  waiting: {
    state: 'waiting',
    completedAt: Date.UTC(2026, 9, 11, 7),
    requestedAt: at(13, 40),
    why: null,
  },
  notAskedFailed: {
    state: 'notAsked',
    completedAt: Date.UTC(2026, 9, 11, 7),
    requestedAt: null,
    why: 'failed',
  },
  notAskedNothing: {
    state: 'notAsked',
    completedAt: Date.UTC(2026, 9, 11, 7),
    requestedAt: null,
    why: 'wroteNothing',
  },
  notNeeded: {
    state: 'notInvalidating',
    completedAt: Date.UTC(2026, 9, 11, 7),
    requestedAt: null,
    why: null,
  },
};

/** Core's rule, which holds region stats' own quiet gap (`RUN_QUIET_MS.region_stats`, two minutes). */
export const REGION_RULE: LivenessRule = CORE_RULE;

/** A recompute started at 13:58, its last beat `quietMin` minutes before the read. */
function runningRun(quietMin: number): NonNullable<AfterwardsView['regionStats']['lastRun']> {
  const self = {
    kind: 'region_stats',
    status: 'running' as const,
    progressAt: READ_AT - quietMin * MIN,
  };
  return {
    runId: RECOMPUTE_ID,
    status: 'running',
    liveness: REGION_RULE(self, READ_AT),
    livenessInputs: { self, passes: [] },
    startedAt: at(13, 58),
    finishedAt: null,
    statesWritten: null,
  };
}

/** Minutes quiet at the read: on pace, past 2× (late), past 10× (stalled) of two minutes. */
function quietFor(state: 'running' | 'late' | 'stalled'): number {
  return state === 'running' ? 1 : state === 'late' ? 8 : 40;
}

const REGION: Record<RegionCase, AfterwardsView['regionStats']['lastRun']> = {
  never: null,
  running: runningRun(quietFor('running')),
  late: runningRun(quietFor('late')),
  stalled: runningRun(quietFor('stalled')),
  finished: {
    runId: RECOMPUTE_ID,
    status: 'succeeded',
    liveness: { state: 'finished' },
    livenessInputs: null,
    startedAt: Date.UTC(2026, 9, 3, 14, 2),
    finishedAt: Date.UTC(2026, 9, 3, 14, 9),
    statesWritten: 5,
  },
  failed: {
    runId: RECOMPUTE_ID,
    status: 'failed',
    liveness: { state: 'finished' },
    livenessInputs: null,
    startedAt: at(12, 40),
    finishedAt: at(12, 44),
    statesWritten: null,
  },
};

/**
 * The read's answer in a pair of states; the catalog last measured on 1 Oct unless `measured` is
 * false; dev's commands, or none when `tierKnown` is false (a deployment that states no tier).
 */
export function afterwardsView(
  cells: CellsCase = 'synced',
  region: RegionCase = 'finished',
  measured = true,
  tierKnown = true,
): AfterwardsView {
  return {
    cells: CELLS[cells],
    regionStats: { lastRun: REGION[region], command: tierKnown ? REGION_STATS_COMMAND : null },
    catalog: {
      measuredOn: measured ? '2026-10-01' : null,
      command: tierKnown ? CATALOG_COVERAGE_COMMAND : null,
    },
  };
}
