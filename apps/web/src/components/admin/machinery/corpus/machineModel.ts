import {
  CORPUS_SCRIPT_PASSES,
  type ConsoleTier,
  type CopyCommand,
  type CorpusPassCommand,
  type CorpusPassName,
  type CorpusPassUnder,
  type CorpusResumeCampaign,
  type CorpusResumeCommands,
  type CorpusResumePass,
  corpusCampaignStopped,
  corpusCopyText,
  corpusPassCommand,
  corpusResumeCommands,
  corpusTierFlags,
  passOfRun,
} from '@skating/core';

import { MACHINE_WORDS as W } from '../runs/commandWords';
import type { CampaignView, LivenessView, RunView } from '../runs/runViews';

/**
 * **What *Your machine* draws** (board 6.2, B01-8d-1, D353) — the view-model between the reads and
 * core's command builders, the one place the web maps either. The commands are core's, drawn and
 * copied exactly as it returns them: the web never edits or re-quotes a command line, and the block's
 * *Copy* is core's copy text (the commands alone, joined so a failing one stops the rest — never a
 * `#` comment line, which zsh would run as a command).
 *
 * - **Under a campaign** (`corpusResumeCommands`): once it has stopped — ended, marked, or stalled —
 *   what core gives, in order, and core's own sentence when it can give nothing (or nothing for the
 *   script's passes: a campaign rebuilt from its runs still gets its by-hand passes). None while it
 *   runs on time or late: core offers nothing while a pass may still be running.
 * - **The honest notes** beside the commands: running the whole script again opens a new campaign row
 *   under the same id; a resumed load reads whatever the merge output on the laptop holds now; a stop
 *   pressed in the console isn't honored between resumed passes; resumed runs that don't rejoin the
 *   campaign list on their own.
 * - **Under a pass** (`corpusPassCommand`): *Run it again*, once the pass has ended; core's reason
 *   when it can't print one safely, never a best-effort command. The run read carries its parent
 *   campaign's recorded flags, so the command is the one the campaign ran; a script pass with no
 *   parent row (an old pass of a rebuilt campaign) has none, and one whose command needs them points
 *   to the campaign's page. A by-hand pass never has a parent row, so where it ran is read off its
 *   own row's `isProd`, as is a pass run outside any campaign.
 * - **Only on the console of the deployment it ran on** (D474): the builders are bound to this
 *   console's own tier ({@link coreCommandsOn}), and on another deployment's console core gives no
 *   command and a line saying where it ran instead.
 */

/** A command block's whole copy: core's, the commands alone joined so a failing one stops the rest. */
export const copyTextOf: (commands: readonly CopyCommand[]) => string = corpusCopyText;

export type ResumeResult = CorpusResumeCommands;
export type PassResult = CorpusPassCommand;

/** Core's two builders, bound to the console's tier, as the pages take them (a story passes its own). */
export type CommandBuilders = {
  resume: (campaign: CorpusResumeCampaign, passes: readonly CorpusResumePass[]) => ResumeResult;
  pass: (pass: CorpusPassName, under: CorpusPassUnder) => PassResult;
};

/**
 * Core's builders on a console of `tier`: the root route's answer from the deployment itself
 * (`lib/deploymentTier`), `unknown` when it gave none it can trust, which offers no commands.
 */
export function coreCommandsOn(tier: ConsoleTier): CommandBuilders {
  return {
    resume: (campaign, passes) => corpusResumeCommands(campaign, passes, tier),
    pass: (pass, under) => corpusPassCommand(pass, under, tier),
  };
}

export type YourMachineModel =
  /** The campaign is still going, or the page isn't a pass: nothing is drawn. */
  | { kind: 'hidden' }
  /** Commands to copy, in order, with the notes the page owes beside them. */
  | {
      kind: 'commands';
      commands: readonly CopyCommand[];
      lead: YourMachineLead;
      /** Why some commands are missing (a rebuilt campaign's script passes). */
      reason: string | null;
      notes: readonly string[];
    }
  /** Nothing to copy, and why. */
  | { kind: 'none'; again: boolean; reason: string };

/** Which lead line the section opens with. */
export type YourMachineLead = 'resume' | 'restart' | 'byHand' | 'handOnly' | 'again';

/** The passes whose command reads the merge's output on the laptop (`.scratch/merge/…`). */
const READS_MERGE_OUTPUT: ReadonlySet<CorpusPassName> = new Set(['load', 'load-sub-areas']);

/** A campaign has stopped once it ended, was marked, or stalled: core's rule, as Health reads it. */
function stopped(view: Pick<CampaignView, 'row' | 'marked'>, liveness: LivenessView): boolean {
  return corpusCampaignStopped({
    status: view.row.status,
    marked: view.marked !== null,
    liveness: liveness.state,
  });
}

/** Is this the whole script again (a stop at or before the merge)? */
const isWholeScript = (c: CopyCommand) =>
  /(^|\/)run-corpus\.sh\b/.test(c.command.split(' ')[0] ?? '');

/** *Your machine* under a campaign, at its liveness on the page's clock. */
export function campaignMachine(
  view: CampaignView,
  liveness: LivenessView,
  builders: CommandBuilders,
): YourMachineModel {
  if (!stopped(view, liveness)) return { kind: 'hidden' };
  // A campaign with no id (rebuilt from runs that kept none) has nothing to resume by.
  if (view.row.campaignId === null) return { kind: 'none', again: false, reason: W.noId };
  const result = builders.resume(
    {
      campaignId: view.row.campaignId,
      flags: view.recorded ? view.flags : null,
      runId: view.row.id,
    },
    view.passes.map((p) => ({ pass: p.pass, by: p.by, state: p.state, skipped: p.skipped })),
  );
  if (result.commands.length === 0) {
    return { kind: 'none', again: false, reason: result.reason ?? W.nothingLeft };
  }
  const left = (state: string) => state !== 'done' && state !== 'skipped' && state !== 'dryRun';
  const scriptLeft = view.passes.some((p) => p.by === 'script' && left(p.state));
  const whole = result.commands.some(isWholeScript);
  // Script passes were printed: the whole script, a resume that rejoins, or (core gave no reason
  // why not) the passes left. A rebuilt campaign's reason means only its by-hand passes are here.
  const resumes = !whole && (result.rejoins || (result.reason === null && scriptLeft));
  const loadLeft = view.passes.some((p) => p.pass === 'load' && left(p.state));
  const notes = [
    ...(whole ? [W.noteWholeScript] : []),
    ...(resumes && loadLeft ? [W.noteMergeOutput] : []),
    ...(resumes ? [W.noteNoStop] : []),
    ...(resumes && !result.rejoins ? [W.noteOwnRows] : []),
  ];
  return {
    kind: 'commands',
    commands: result.commands,
    // Script passes left but held back by core's reason: the by-hand ones alone, never *done*.
    lead: whole
      ? 'restart'
      : resumes
        ? 'resume'
        : result.reason !== null && scriptLeft
          ? 'handOnly'
          : 'byHand',
    reason: result.reason,
    notes,
  };
}

/** *Run it again* under a pass's page, once it has ended; hidden while it runs or for a non-pass. */
export function passMachine(view: RunView, builders: CommandBuilders): YourMachineModel {
  const { doc } = view;
  if (doc.status === 'running' && view.marked === null) return { kind: 'hidden' };
  const pass: CorpusPassName | null = passOfRun(doc);
  if (pass === null) return { kind: 'hidden' };
  // A script pass with no campaign row over it isn't one the script ran under a recorded campaign:
  // an old pass of a rebuilt campaign, or a load `run-canonical.sh` ran on one state's file. Its
  // command can't be rebuilt from the plan (the plan's load reads the whole merge), so none is
  // printed rather than a different load.
  if (view.parent === null && (CORPUS_SCRIPT_PASSES as readonly string[]).includes(pass)) {
    return { kind: 'none', again: true, reason: W.notLinked };
  }
  // Where the pass ran, by its own row: `isProd`, which `importRuns.start` stamps from the
  // deployment's own tier, so a row copied to another deployment still says where it ran.
  const ran = doc.isProd ? 'production' : 'dev';
  // The pass's campaign, with the flags its parent row recorded (`null`: a rebuilt campaign). A
  // by-hand pass has no parent row (the script sets no `RUN_CORPUS_PARENT` for one; a script pass
  // with none was refused above), and its line reads no flag but `--prod`: its own row's tier gives
  // that, by core's rule (`corpusTierFlags`), so its page and its campaign's agree on where it ran.
  // A pass outside any campaign is run again by its row's tier alone.
  const under: CorpusPassUnder =
    doc.campaignId === undefined
      ? ran
      : {
          campaignId: doc.campaignId,
          flags: view.parent === null ? corpusTierFlags(ran) : view.parent.flags,
          ...(view.parent !== null && { runId: view.parent.id }),
        };
  const result = builders.pass(pass, under);
  if (result.command === null) {
    return { kind: 'none', again: true, reason: result.reason };
  }
  return {
    kind: 'commands',
    commands: [result.command],
    lead: 'again',
    reason: null,
    // The same command the campaign page's resume prints, and the same note it owes beside it.
    notes: READS_MERGE_OUTPUT.has(pass) ? [W.noteMergeOutput] : [],
  };
}
