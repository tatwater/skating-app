import {
  CORPUS_HAND_PASSES,
  CORPUS_SCRIPT_PASSES,
  type CopyCommand,
  type CorpusResumePass,
} from '@skating/core';

import type { CommandBuilders } from './machineModel';
import { boardCampaign, NOW_MARKED, NOW_STALLED } from './runFixtures';
import type { CampaignView, PassRowView } from './runViews';

/**
 * **Core's command builders, imitated** — for stories and tests only, standing in for
 * `corpusResumeCommands` and `corpusPassCommand` in the shapes they land with (`reason`, `rejoins`,
 * the pass command's union) and their words, so the stories draw what the page will. The page draws
 * whatever a builder returns; core's own property tests prove the commands.
 */

const TOOL: Record<string, string> = {
  'build-region': '@skating/admin-areas',
  'seed-standing': '@skating/seed-destinations',
};

const COMMENT: Record<string, string> = {
  'build-region': 'Rebuilds the region masks. Safe to rerun.',
  merge: 'Merges the three catalogs again. Every pass after it reads what it writes.',
  load: 'Loads the bodies from the last merge on this machine. An upsert, safe to rerun.',
  'load-sub-areas':
    'Bays after their lakes, audited to the actor. Safe to rerun; skip it if the merge emitted no sub-areas.',
  landmarks:
    'Matches OSM and GNIS names to the bodies just loaded. Writes files only, safe to rerun.',
  'load-landmarks':
    'Loads the matched landmarks. Safe to rerun: a moderator’s edits and removals survive it.',
  'load-landmark-names':
    'Queues the unplaced names for review. Safe to rerun: a decided name never reopens.',
  'prune-floor':
    'A dry run. Add --apply to move rows the floor refuses to dormant (never deleted).',
  'seed-standing': 'A dry run. Add --apply to shelve new bodies with no sign anyone uses them.',
  'retire-absorbed': 'A dry run. Add --apply to fold the duplicates the merge absorbed.',
};

const ARGS: Record<string, (campaign: string[], actor: string[]) => string[]> = {
  load: (c) => ['.scratch/merge/bodies.ndjson', ...c],
  'load-sub-areas': (c, a) => ['.scratch/merge/sub-areas.ndjson', ...c, ...a, '--apply'],
  landmarks: (c) => [
    '--refresh-bodies',
    '--mentions=../../training_data/google_group/mentions/mentions.csv',
    ...c,
  ],
  'load-landmarks': (c) => [...c, '--apply'],
  'load-landmark-names': (c) => [...c, '--apply'],
  'seed-standing': (c) => [...c, '--gazetteer=../../training_data/google_group/gazetteer.csv'],
};

const SCRIPT = new Set([
  'build-region',
  'merge',
  'load',
  'load-sub-areas',
  'landmarks',
  'load-landmarks',
  'load-landmark-names',
]);
const FLAG_READERS = new Set([
  'merge',
  'load-sub-areas',
  'landmarks',
  'load-landmarks',
  'load-landmark-names',
]);
const DONE = new Set(['done', 'skipped', 'dryRun']);
const NOT_RECORDED = 'This campaign’s flags weren’t recorded, so its passes can’t be filled in.';

function line(
  pass: string,
  campaignId: string | null,
  flags: readonly string[],
  runId: string | undefined,
): string {
  const env = SCRIPT.has(pass)
    ? [...(runId === undefined ? [] : [`RUN_CORPUS_PARENT=${runId}`]), `RUN_CORPUS_PASS=${pass}`]
    : [];
  const campaign = campaignId === null ? [] : [`--campaign=${campaignId}`];
  const actor = flags.filter((f) => f.startsWith('--actor='));
  const args = ARGS[pass]?.(campaign, actor) ?? campaign;
  return [...env, 'pnpm', '--filter', TOOL[pass] ?? '@skating/etl', pass, ...args].join(' ');
}

export const BOARD_COMMANDS: CommandBuilders = {
  resume: (campaign, passes: readonly CorpusResumePass[]) => {
    const flagsRecorded = campaign.flags !== null;
    if (passes.some((p) => p.state === 'running' || p.state === 'late')) {
      return {
        commands: [],
        flagsRecorded,
        reason: 'A pass is still running. Its commands show once the campaign stops.',
        rejoins: false,
      };
    }
    // The plan's passes, as core reads them: one the campaign never recorded is not done.
    const stateOf = (pass: string) => passes.find((p) => p.pass === pass)?.state;
    const remaining = CORPUS_SCRIPT_PASSES.filter((pass) => !DONE.has(stateOf(pass) ?? '')).map(
      (pass) => ({ pass }),
    );
    let script: CopyCommand[] = [];
    let reason: string | null = null;
    const stop = remaining[0];
    if (stop !== undefined) {
      if (campaign.flags === null) reason = NOT_RECORDED;
      else if (stop.pass === 'build-region' || stop.pass === 'merge') {
        script = [
          {
            comment:
              'The merge starts over: run the whole script again. It writes its manifest last, so nothing after it may run on a half merge.',
            command: ['scripts/etl/run-corpus.sh', campaign.campaignId, ...campaign.flags].join(
              ' ',
            ),
          },
        ];
      } else {
        const flags = campaign.flags;
        script = remaining.map((p) => ({
          comment: COMMENT[p.pass] ?? '',
          command: line(p.pass, campaign.campaignId, flags, campaign.runId),
        }));
      }
    }
    const whole = script[0]?.command.startsWith('scripts/etl/run-corpus.sh') === true;
    const left = CORPUS_HAND_PASSES.filter((pass) => {
      const st = stateOf(pass) ?? '';
      return !DONE.has(st) && st !== 'stalled' && st !== 'waiting';
    }).map((pass) => ({ pass, state: stateOf(pass) }));
    const hand = [
      ...left.filter((p) => p.state === 'required'),
      ...left.filter((p) => p.state !== 'required'),
    ].map((p) => ({
      comment: COMMENT[p.pass] ?? '',
      command: line(p.pass, campaign.campaignId, [], undefined),
    }));
    return {
      commands: [...script, ...hand],
      flagsRecorded,
      reason,
      rejoins: campaign.runId !== undefined && script.length > 0 && !whole,
    };
  },
  pass: (pass, campaign) => {
    if (campaign === null && pass === 'load-sub-areas') {
      return {
        command: null,
        reason: 'It needs the --actor= its campaign gave it: every sub-area write is audited.',
      };
    }
    // A pass whose command reads a flag can't be filled in without the campaign's flags.
    if (campaign !== null && campaign.flags === null && FLAG_READERS.has(pass)) {
      return { command: null, reason: NOT_RECORDED };
    }
    return {
      command: {
        comment: COMMENT[pass] ?? '',
        command: line(pass, campaign?.campaignId ?? null, campaign?.flags ?? [], campaign?.runId),
      },
      reason: null,
    };
  },
};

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
