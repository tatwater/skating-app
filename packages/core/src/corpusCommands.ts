/**
 * **The commands Machinery prints for the laptop** (B01-8d-1, D353): *Your machine* under a corpus
 * campaign — the passes to finish it from the one it stopped at, filled from the campaign's id and
 * its recorded flags, then the by-hand passes not yet run — and *Afterwards*' two commands to copy
 * (region stats and catalog coverage). The console runs none of them; it prints what to type.
 *
 * Pure, as `corpusRunPlan` is: the campaign page's passes (the server's `PassRowView`s) go in, text
 * comes out. `run-corpus.sh` has no resume flag (Ma58), so a resume is every remaining pass typed
 * out; a guard in `packages/guards` holds each command's `pnpm --filter … <verb>` and flags to the
 * script. Never `--prod`: the script doesn't plumb it, and every command here is dev's.
 *
 * PLACEHOLDER (the seams, B01-8d-1): the types and constants are the contract; S9 builds
 * {@link corpusResumeCommands} and {@link corpusPassCommand}, with their property tests.
 */

import type { CorpusPassName } from './corpusRunPlan';

/** One command to copy, with the one-line comment printed above it (`# …`). */
export interface CopyCommand {
  /** Says whether a rerun is safe, or why the order matters; no leading `#`. */
  comment: string;
  /** A whole shell line, as typed from the repo's root. */
  command: string;
}

/**
 * A pass's state on the campaign page — the server's `PassRowView['state']`, verbatim (core can't
 * import the Convex package; a type test there holds the two together).
 */
export type CorpusPassState =
  | 'done'
  | 'running'
  | 'late'
  | 'stalled'
  | 'waiting'
  | 'failed'
  | 'skipped'
  | 'notRun'
  | 'required'
  | 'dryRun';

/** What {@link corpusResumeCommands} reads of a pass: a `PassRowView` is one as it stands. */
export interface CorpusResumePass {
  /** `corpusRunPlan`'s name; an unknown name (a newer script's) is passed over, never guessed. */
  pass: string;
  by: 'script' | 'hand';
  state: CorpusPassState;
  /** Why the script skipped it, when it did. */
  skipped: string | null;
}

/** What {@link corpusResumeCommands} reads of the campaign: its id, and its flags when recorded. */
export interface CorpusResumeCampaign {
  campaignId: string;
  /**
   * The flags `run-corpus.sh` was given (`importRuns.campaign.flags`); `null` for a reconstructed
   * campaign (D341's backfill), whose flags were never recorded — the commands then leave
   * `<profileId>` and the like as placeholders and say so.
   */
  flags: readonly string[] | null;
}

export interface CorpusResumeCommands {
  /** In the order to run them: the script's remaining passes, then the by-hand ones. */
  commands: CopyCommand[];
  /** false: the campaign's flags weren't recorded (*This campaign's flags weren't recorded*). */
  flagsRecorded: boolean;
}

/**
 * The commands to finish a campaign (board 6.2's *Your machine*): under one that stopped, failed,
 * was marked or stalled, the pass it stopped at and every later script pass not skipped, each with
 * the flags the script would pass it; a failed merge is the whole script again (the merge writes
 * its manifest last, so nothing after it may run on a half merge). Then the by-hand passes not yet
 * run, *retire-absorbed* first while it is required. Under a finished campaign, the by-hand passes
 * alone.
 *
 * PLACEHOLDER: returns no commands (S9).
 */
export function corpusResumeCommands(
  campaign: CorpusResumeCampaign,
  _passes: readonly CorpusResumePass[],
): CorpusResumeCommands {
  return { commands: [], flagsRecorded: campaign.flags !== null };
}

/**
 * *Run it again* under a single pass's page: that pass's command, with its campaign's id and flags
 * when it ran under one (`null`: a pass run on its own, as `run-canonical.sh`'s loads are).
 *
 * PLACEHOLDER: returns an empty command (S9).
 */
export function corpusPassCommand(
  _pass: CorpusPassName,
  _campaign: CorpusResumeCampaign | null,
): CopyCommand {
  return { comment: '', command: '' };
}

/**
 * *Afterwards*' region stats line (D353): the console has no button for it (the founder, fork 2
 * (c)); the page shows when it last ran and this, to copy. An internal action on Convex, run from
 * the laptop against dev; it pages the whole `waterBodies` table (Ma60).
 */
export const REGION_STATS_COMMAND =
  'pnpm --filter @skating/convex exec convex run regionStats:recompute';

/**
 * *Afterwards*' catalog coverage line: a laptop command that queries USGS's 3DHP service and records
 * a `catalog_edh_coverage` snapshot; nothing of it runs on Convex.
 */
export const CATALOG_COVERAGE_COMMAND = 'pnpm --filter @skating/etl measure-3dhp';
