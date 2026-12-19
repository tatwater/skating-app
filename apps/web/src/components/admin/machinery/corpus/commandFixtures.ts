import type { CampaignView, PassRowView } from '../runs/runViews';
import { type CommandBuilders, coreCommandsOn } from './machineModel';
import { boardCampaign, NOW_MARKED, NOW_STALLED } from './runFixtures';

/**
 * The stories' and tests' command builders: core's own, on dev's console (where the board's
 * campaigns ran), so every story draws the commands the page will (core's property tests and the
 * `run-corpus.sh` guard prove them).
 */
export const BOARD_COMMANDS: CommandBuilders = coreCommandsOn('dev');

/** Core's builders on production's console: a dev campaign's commands aren't offered there. */
export const PRODUCTION_CONSOLE_COMMANDS: CommandBuilders = coreCommandsOn('production');

/** The board's campaign, marked failed at the load: every later pass still to run. */
export function stoppedCampaign(): CampaignView {
  return boardCampaign(NOW_MARKED, {
    marked: {
      by: { id: 'p_teagan' as never, name: 'Teagan Atwater', avatarUrl: null },
      at: NOW_MARKED,
      reason: 'Laptop slept; no process.',
      loaderFinish: null,
    },
  });
}

/** The board's campaign at 14:12, stalled at the load. */
export const stalledCampaign = (): CampaignView => boardCampaign(NOW_STALLED);

/** The board's campaign marked at the merge: the whole script again. */
export function mergeFailedCampaign(): CampaignView {
  const c = stoppedCampaign();
  return {
    ...c,
    passes: c.passes.map((p) =>
      p.pass === 'merge'
        ? { ...p, state: 'failed' }
        : p.pass === 'load'
          ? { ...p, state: 'waiting', run: null }
          : p,
    ),
  };
}

/** A campaign the script finished, with `hand` the by-hand passes' states. */
export function finishedCampaign(
  hand: Partial<Record<string, PassRowView['state']>> = {},
): CampaignView {
  const board = boardCampaign(NOW_STALLED);
  const passes = board.passes.map(
    (p): PassRowView =>
      p.by === 'script'
        ? {
            ...p,
            state: 'done',
            run:
              p.run === null
                ? null
                : { ...p.run, finishedAt: p.run.finishedAt ?? NOW_STALLED - 60_000 },
          }
        : { ...p, state: hand[p.pass] ?? 'notRun' },
  );
  return {
    ...board,
    row: {
      ...board.row,
      status: 'succeeded',
      liveness: { state: 'finished' },
      livenessInputs: null,
      finishedAt: NOW_STALLED - 60_000,
    },
    liveness: { state: 'finished' },
    passes,
  };
}
