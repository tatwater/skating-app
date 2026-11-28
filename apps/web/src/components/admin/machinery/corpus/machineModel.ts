import {
  type CopyCommand,
  type CorpusPassName,
  type CorpusResumeCampaign,
  type CorpusResumePass,
  corpusPassCommand,
  corpusResumeCommands,
  passOfRun,
} from '@skating/core';

import { MACHINE_WORDS as W } from '../runs/commandWords';
import type { CampaignView, LivenessView, RunView } from './runViews';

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
 *   when it can't print one safely, never a best-effort command. The run read carries the campaign's
 *   id but not its flags, so a pass whose command needs them points to the campaign's page.
 *
 * **Built to the command builders' final shapes** (`reason`, `rejoins`, the pass command's union,
 * `corpusCopyText`), which land beside this in the same PR; until then `CORE_COMMANDS` reads core's
 * placeholders through {@link normalizeResume} and {@link normalizePass}, which accept either shape.
 */

/** A command block's whole copy: core's `corpusCopyText` (swap in at the merge; the same text). */
export function copyTextOf(commands: readonly CopyCommand[]): string {
  return commands.map((c) => c.command).join(' && \\\n');
}

export type ResumeResult = {
  commands: CopyCommand[];
  flagsRecorded: boolean;
  /** Core's sentence for why nothing (or nothing of the script's) can be printed. */
  reason: string | null;
  /** The script passes printed rejoin the campaign's row in the run log. */
  rejoins: boolean;
};

export type PassResult = { command: CopyCommand; reason: null } | { command: null; reason: string };

/** Core's two builders, as the pages take them (a story passes its own). */
export type CommandBuilders = {
  resume: (
    campaign: CorpusResumeCampaign & { runId?: string },
    passes: readonly CorpusResumePass[],
  ) => ResumeResult;
  pass: (
    pass: CorpusPassName,
    campaign: (CorpusResumeCampaign & { runId?: string }) | null,
  ) => PassResult;
};

/** Core's resume answer in its final shape, from either the placeholder's or the real one's. */
export function normalizeResume(r: {
  commands: CopyCommand[];
  flagsRecorded: boolean;
  reason?: string | null;
  rejoins?: boolean;
}): ResumeResult {
  return {
    commands: r.commands,
    flagsRecorded: r.flagsRecorded,
    reason: r.reason ?? null,
    rejoins: r.rejoins ?? false,
  };
}

/** Core's pass answer in its final shape (a bare `CopyCommand` is the placeholder's). */
export function normalizePass(r: unknown): PassResult {
  const o = r as Partial<CopyCommand> & { command?: unknown; reason?: unknown };
  if (typeof o.command === 'string') {
    return o.command === ''
      ? { command: null, reason: W.noCommand }
      : { command: { comment: o.comment ?? '', command: o.command }, reason: null };
  }
  if (o.command !== null && typeof o.command === 'object') {
    return { command: o.command as CopyCommand, reason: null };
  }
  return { command: null, reason: typeof o.reason === 'string' ? o.reason : W.noCommand };
}

export const CORE_COMMANDS: CommandBuilders = {
  resume: (campaign, passes) => normalizeResume(corpusResumeCommands(campaign, passes)),
  pass: (pass, campaign) => normalizePass(corpusPassCommand(pass, campaign)),
};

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
export type YourMachineLead = 'resume' | 'restart' | 'byHand' | 'again';

/** A campaign has stopped once it ended, was marked, or stalled. */
function stopped(view: Pick<CampaignView, 'row' | 'marked'>, liveness: LivenessView): boolean {
  return view.row.status !== 'running' || view.marked !== null || liveness.state === 'stalled';
}

/** Is this the whole script again (a stop at or before the merge)? */
const isWholeScript = (c: CopyCommand) =>
  /(^|\/)run-corpus\.sh\b/.test(c.command.split(' ')[0] ?? '');

/** *Your machine* under a campaign, at its liveness on the page's clock. */
export function campaignMachine(
  view: CampaignView,
  liveness: LivenessView,
  builders: CommandBuilders = CORE_COMMANDS,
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
    lead: whole ? 'restart' : resumes ? 'resume' : 'byHand',
    reason: result.reason,
    notes,
  };
}

/** *Run it again* under a pass's page, once it has ended; hidden while it runs or for a non-pass. */
export function passMachine(
  view: RunView,
  builders: CommandBuilders = CORE_COMMANDS,
): YourMachineModel {
  const { doc } = view;
  if (doc.status === 'running' && view.marked === null) return { kind: 'hidden' };
  const pass: CorpusPassName | null = passOfRun(doc);
  if (pass === null) return { kind: 'hidden' };
  // The run read doesn't carry the campaign's flags: core fills what it can without them.
  const campaign =
    doc.campaignId === undefined
      ? null
      : {
          campaignId: doc.campaignId,
          flags: null,
          ...(view.parent !== null && { runId: view.parent.id }),
        };
  const result = builders.pass(pass, campaign);
  if (result.command === null) {
    return {
      kind: 'none',
      again: true,
      // Core's "flags weren't recorded" would be wrong here: they were, this page just doesn't read
      // them. Its other reasons (an unsafe id, a pass that needs an --actor=) stand as they are.
      reason:
        campaign !== null && /flags weren’t recorded/.test(result.reason)
          ? W.flagsElsewhere
          : result.reason,
    };
  }
  return { kind: 'commands', commands: [result.command], lead: 'again', reason: null, notes: [] };
}
