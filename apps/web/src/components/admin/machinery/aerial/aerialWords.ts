import {
  AERIAL_COUNTS,
  AERIAL_FIRST_RECONCILE_ROUND,
  AERIAL_FLY_APP,
  AERIAL_VERIFY_CHECKS,
  type AerialBuildStage,
  aerialCheckCountName,
  aerialStagePace,
  NAIP_STATES,
} from '@skating/core';

import { calendarDayMonthYear } from '../../shell/timeWords';
import { humanize } from '../runs/runFormat';

/**
 * **Every word Machinery › Summer aerial says** — the sidebar entry's builds list and the build page,
 * in one module for the founder's copy pass. Core's facts (`aerialBuild.ts`) carry numbers and
 * states; this file turns them into sentences, and *What to watch* is the phase doc's first-hours
 * checks (the full run's first hours) in the page's own words, with their commands.
 *
 * This page is about building a summer photograph: Machines, tiles, flight dates. Nothing here says
 * or implies anything about the ice (D3: the console's banned-phrase list scans every string here,
 * `aerialModel.test.ts`), no decision number, section mark, phase token or check label, and a count
 * that wasn't written reads *not reported yet*, never 0.
 */

// ── The entry and its list ──────────────────────────────────────────────────────────────────────

/** The sidebar lane (the frame's word), and the page word over the builds. */
export { SUMMER_AERIAL } from '../words/machineryWords';
/** The kicker beside the page word. */
export const BUILDS_KICKER = 'Builds';
/** The builds list's accessible name. */
export const BUILDS_LABEL = 'Summer aerial builds';
/** The detail column's accessible name. */
export const BUILD_LABEL = 'Build';
/** No build has ever reported: what the entry is for, promising nothing. */
export const NO_BUILDS =
  'Summer aerial builds you start from your laptop are listed here as they run, each with its stages and what to type next.';
/** The list-end tab when every build is listed. */
export const allBuilds = (n: number) => `All ${n.toLocaleString('en-US')}`;
/** …when the server listed its newest and says there are more. */
export const newestBuilds = (n: number) => `The newest ${n.toLocaleString('en-US')}`;
export const BUILDS_FAILED = 'The builds didn’t load.';
export const BUILD_FAILED = 'The build didn’t load.';
export const NOTHING_OPEN = 'No build open';
export const NOTHING_OPEN_HINT = 'Choose a build to see its stages and what to type next.';
export const RUN_MISSING =
  'That run isn’t part of a summer aerial build here. The link may be wrong, or the row was removed.';

/** A build's scope chip: the whole region, a pilot, or a narrowed (partial) build. */
export const SCOPE_WORDS = {
  whole: 'whole region',
  pilot: 'pilot',
  partial: 'partial',
} as const;

/** The list row's state chip, by the build's state. */
export const BUILD_CHIP = {
  running: 'running',
  late: 'late',
  stalled: 'stalled',
  waiting: 'waiting',
  notRecorded: 'no heartbeat',
  between: 'between stages',
  failed: 'failed',
  refused: 'refused',
  checksFailed: 'checks failed',
  built: 'built',
  nothing: 'nothing yet',
} as const;

/** "Started 13:02". */
export const startedAt = (when: string) => `Started ${when}`;
/** "Tiles running", "Verify failed", "Built and checked". The list row's stage words. */
export const reachedWords = (stage: AerialBuildStage, state: string) =>
  `${STAGE_NAME[stage]} ${state}`;

// ── The stages ──────────────────────────────────────────────────────────────────────────────────

/** A stage's name, capitalized (the table's first column, the stat lines). */
export const STAGE_NAME: Readonly<Record<AerialBuildStage, string>> = {
  select: 'Select',
  tiles: 'Tiles',
  assemble: 'Assemble',
  verify: 'Verify',
};
/** A stage's name inside a sentence. */
export const stageWord = (stage: AerialBuildStage) => STAGE_NAME[stage].toLowerCase();

/** A stage's state in the *Stages* table, and an earlier run's under it. */
export const STAGE_STATE = {
  done: 'Done',
  running: 'Running',
  late: 'Late',
  stalled: 'Stalled',
  failed: 'Failed',
  marked: 'Marked failed',
  refused: 'Refused',
  checksFailed: 'Checks failed',
  notStarted: 'Not started',
  earlier: 'Ran before the last select',
  abandoned: 'Abandoned',
} as const;

/** An earlier run of a stage, drawn under it in *Stages*: the name cell's words. */
export const EARLIER_RUN = 'Earlier run';
/**
 * Under an abandoned run: why it no longer counts. It was never closed, and a later run of the stage
 * finished after it went quiet, so the build reads by that one; *Mark failed* tidies it if wanted.
 */
export const ABANDONED_NOTE = 'Left open when a later run finished';

/** The same, inside the *Stages* stat's line ("tiles stalled"). */
export const STAGE_STATE_LOWER = {
  running: 'running',
  late: 'late',
  stalled: 'stalled',
  waiting: 'waited on',
  failed: 'failed',
  refused: 'refused',
  checksFailed: 'failed its checks',
} as const;

/**
 * A ` · `-joined line that breaks only after a dot: each part's spaces, and the space before each
 * dot, made non-breaking — "2 done · assemble refused ·" over "1 to go", never "· 1 to" over "go".
 */
export function unbroken(line: string): string {
  return line
    .split(' · ')
    .map((part) => part.replace(/ /g, '\u00a0'))
    .join('\u00a0· ');
}

/** "2 runs" where a stage ran more than once. */
export const runsWords = (n: number) => `${n.toLocaleString('en-US')} runs`;

// ── The head ────────────────────────────────────────────────────────────────────────────────────

export const KICKER_BUILD = 'Summer aerial build';
export const KICKER_PILOT = (name: string | null) => (name === null ? 'pilot' : `pilot ${name}`);
/** A narrowed build: its states when it was narrowed to some (a `--cells` or `--from-current` build covers them all). */
export const KICKER_PARTIAL = (states: readonly string[] | null) =>
  states === null || states.length === 0 || states.length >= NAIP_STATES.length
    ? 'partial'
    : `partial · ${states.join(', ')}`;
export const PRODUCTION = 'Production';
export const DRY_RUN = 'Dry run';

/**
 * The head's badge, by the build's state (a running one's liveness words are the run pages'). A
 * failed, refused or checks-failed build says it in the *Stages* table's word for its stage (one word
 * everywhere on the page: the badge, the table and the *Ended* stat; and the sidebar's tail and
 * Health say the same word, lower case in the tail: `HEALTH_WORD_TITLE`, `HEALTH_WORD_TAIL`).
 */
export const BADGE = {
  nothing: 'Nothing reported yet',
  between: 'Nothing running',
  failed: STAGE_STATE.failed,
  refused: STAGE_STATE.refused,
  checksFailed: STAGE_STATE.checksFailed,
  built: 'Built and checked',
} as const;

// ── The stats ───────────────────────────────────────────────────────────────────────────────────

export const STAGES = 'Stages';
/** "1 done · tiles running · 2 to go". */
export const doneWords = (n: number) => `${n} done`;
export const toGoWords = (n: number) => `${n} to go`;
/** A count the stage hasn't written. */
export const NOT_REPORTED = 'Not reported yet';
/** A stat's unit when its whole is known: "of 1,764 landed", "of 262 GB". */
export const ofWhole = (whole: string, unit?: string) =>
  unit === undefined ? `of ${whole}` : `of ${whole} ${unit}`;
export const notReported = (what: string) => `${what}: not reported yet`;

export const CELLS = 'Cells';
export const CELLS_UNIT = 'cells';
export const THUMBNAILS = 'Thumbnails scored';
export const SCORING = 'Scoring thumbnails to pick each cell’s frames';
export const workTilesToCut = (n: number) => `${n.toLocaleString('en-US')} work tiles to cut`;

export const WORK_TILES = 'Work tiles landed';
/**
 * The tiles stage's round: core's `AERIAL_FIRST_RECONCILE_ROUND` (0) is the first reconcile, before
 * anything is spawned (`tiles.ts` counts it so); then 1–3.
 */
export const roundWords = (round: number) =>
  round === AERIAL_FIRST_RECONCILE_ROUND
    ? 'Checking what landed before'
    : `Round ${round.toLocaleString('en-US')}`;
export const roundsWords = (n: number) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? 'round' : 'rounds'}`;
export const outstandingWords = (n: number) => `${n.toLocaleString('en-US')} outstanding`;

export const WRITTEN = 'Written';
export const GB = 'GB';
export const zoomWords = (z: number) => `Zoom ${z}`;
/** The write rate: whole MB/s, a tenth under 10 (so a crawl never reads "0 MB/s"). */
export const rateWords = (mbps: number) => `${mbps < 10 ? mbps.toFixed(1) : mbps.toFixed(0)} MB/s`;
/** Time left, only from a measured write rate (core's `secondsLeft`). */
export const leftWords = (left: string) => `about ${left} to go`;
export const NO_RATE_YET = 'Write rate after two beats five minutes apart';
export const workTilesRead = (read: string, of: string) => `${read} of ${of} work tiles read`;

export const CHECKS = 'Checks passed';
export const checksProblems = (n: number) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? 'check found problems' : 'checks found problems'}`;
export const countsRead = (read: string, of: string) =>
  `Tile counts: ${read} of ${of} work tiles read`;
export const CHECKING = 'Checking the archive';

export const SIZE = 'Size';
export const ELAPSED = 'Elapsed';
export const TOOK = 'Took';

// ── The notes under the stats ──────────────────────────────────────────────────────────────────

/** What the build does about the Fly app's 25, after every form of the Fly line. */
const FLY_CAP =
  'The build keeps the Fly app at 25 or fewer, counting the winter imagery’s cuts; those cuts don’t wait for it, so they can add a few on top.';
const machinesWere = (machines: number) =>
  `${machines.toLocaleString('en-US')} of this build’s Machines ${machines === 1 ? 'was' : 'were'} up`;
/** The Fly line, from the laptop's count and the time Fly's listing gave it (`machinesUpAt`). */
export const flyLine = (machines: number, at: string) =>
  `${machinesWere(machines)} at ${at}, as your laptop last counted. ${FLY_CAP}`;
/** The same, when that count is older than two of the laptop's beats (Fly's listing failing). */
export const flyLineStale = (machines: number, at: string) =>
  `Your laptop last counted at ${at}: ${machinesWere(machines)} then. ${FLY_CAP}`;
/** Tiles open, and no count from Fly's listing yet. */
export const FLY_NOT_COUNTED = `Your laptop hasn’t counted this build’s Machines yet. ${FLY_CAP}`;
export const FLY_ASSEMBLER = 'The assembler runs on one Machine.';

/** Between stages: "Tiles finished at 18:02, 47 min ago, and assemble hasn't started." */
export const betweenLine = (
  last: AerialBuildStage,
  at: string,
  ago: string,
  next: AerialBuildStage,
) => `${STAGE_NAME[last]} finished at ${at}, ${ago} ago, and ${stageWord(next)} hasn’t started.`;

/**
 * Between stages, when the next stage did run — before the last select, so its work is an older
 * selection's: "Verify finished at 18:02, 47 min ago, and tiles ran before the last select, so it
 * needs running again."
 */
export const betweenAgainLine = (
  last: AerialBuildStage,
  at: string,
  ago: string,
  next: AerialBuildStage,
) =>
  `${STAGE_NAME[last]} finished at ${at}, ${ago} ago, and ${stageWord(next)} ran before the last select, so it needs running again.`;

/** Nothing reported under the id yet (the printed link opened before select's row). */
export const nothingLine = (campaign: string) =>
  `Nothing has reported under ${campaign} yet. A stage’s row appears here as it starts; a stage that refuses before it starts writes nothing here — read the terminal.`;

/** The commands a stage's error can start with: named as typed, never capitalized. */
const COMMAND_WORDS: ReadonlySet<string> = new Set([
  'rclone',
  'rcat',
  'fly',
  'flyctl',
  'pmtiles',
  'gdal',
  'gdalwarp',
  'gdalbuildvrt',
  'gdal_translate',
  'jq',
  'pnpm',
  'node',
  'tar',
  'curl',
  'caffeinate',
]);

/**
 * A stage's error as a sentence, its words untouched: the first word capitalized when it is a plain
 * lowercase word (never a path, a key or a flag), and a period when it ends without one. The
 * stages write their errors as terminal lines (*this image's assembler writes …; nothing was read
 * or written*); the page reads them as prose.
 */
export function asSentence(text: string): string {
  const t = text.trim();
  if (t === '') return t;
  const first = t.split(/\s/, 1)[0] ?? '';
  const plain =
    /^[a-z][a-z’'-]*[,:;]?$/.test(first) && !COMMAND_WORDS.has(first.replace(/[,:;]$/, ''));
  const lead = plain ? t.charAt(0).toUpperCase() + t.slice(1) : t;
  return /[.!?…:]["”’)]*$/.test(lead) ? lead : `${lead}.`;
}

/** A failed stage, its error after. */
export const failedLead = (stage: AerialBuildStage) => `${STAGE_NAME[stage]} failed`;
/** A refusal after the row opened. */
export const refusedLead = (stage: AerialBuildStage) =>
  stage === 'assemble' ? 'The assembler refused' : `${STAGE_NAME[stage]} refused`;
/** A tiles failure's work tiles: "12 work tiles never landed: a, b, c, d, e and 7 more." */
export function neverLanded(total: number, keys: readonly string[]): string {
  const more = total - keys.length;
  const list =
    keys.length === 0 ? '' : `: ${keys.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
  return `${total.toLocaleString('en-US')} ${total === 1 ? 'work tile' : 'work tiles'} never landed${list}.`;
}
export const TILES_AGAIN = 'Run the tiles stage again: work tiles that landed stay landed.';
export const MACHINE_LOG = 'A Machine’s log:';
export const NO_ERROR = 'It recorded no error.';
export const CAPPED =
  'This build has more stage rows than the page reads: its oldest attempts aren’t counted here.';

/** The mark on the shown row (who and why are drawn with it). */
export const markedAt = (clock: string) => `Marked failed · ${clock}`;
export const MARK_STOPS_NOTHING =
  'The mark closes this stage’s row here. Your laptop’s run and any Fly Machine went on regardless.';
export const loaderLater = (status: 'succeeded' | 'failed') =>
  status === 'succeeded'
    ? 'The laptop later closed the stage itself: succeeded'
    : 'The laptop later closed the stage itself: failed';

// ── The sections ────────────────────────────────────────────────────────────────────────────────

export const STAGES_SECTION = 'Stages';
export const ON_YOUR_MACHINE = 'On your machine · run-aerial.sh';
export const STAGE_HEAD = 'Stage';
export const WHAT_IT_DOES = 'What it does';
export const STATE_HEAD = 'State';
export const STARTED_HEAD = 'Started';
export const TOOK_HEAD = 'Took';
export const RUNS_HEAD = 'Runs';

export const LIVE_TAIL = 'Live tail';
export const LOG = 'Log';
export const outcomeOf = (stage: AerialBuildStage) => `Outcome of ${stageWord(stage)}`;
export const OUTCOME_SO_FAR = 'Outcome so far';

export const WHAT_TO_WATCH = 'What to watch';
export const WATCH_FOR = 'Watch';
export const WATCH_TRIPS = 'Trips at';
export const WATCH_THEN = 'Then';

export const WHAT_TO_CHECK = 'What to check';
export const CHECK_TERMINAL = 'Your terminal';
export const CHECK_TERMINAL_BODY =
  'Is it still printing? A laptop that slept carries on when it wakes, and the Machines never stopped.';
export const CHECK_LOG = 'The log file';
export const CHECK_FLY = 'Fly';
export const CHECK_RELAY =
  'On this stage, quiet can mean your laptop stopped passing on the assembler’s progress — asleep or closed — while the Machine works on. Wake the laptop first, then look at Fly before marking anything.';
/** *Mark failed*'s tooltip on a build's stage: what it does here, and what it doesn't. */
export const MARK_FAILED_WHAT = 'Marks this stage failed here. It stops nothing on Fly.';
export const MARK_FAILED_LINE =
  'Mark failed closes this stage’s row here. It doesn’t stop your laptop’s run or any Fly Machine: they run on and land their work. To stop them, stop the run in its terminal, then use the last command under Your machine.';
export const REFUSES_BEFORE =
  'A stage that refuses before it starts writes nothing here: its reason is in the terminal and the log file.';

export const YOUR_MACHINE = 'Your machine';
export const YOUR_MACHINE_LEAD =
  'Each one on its own, from the repo’s root on your laptop. The console runs none of them.';
/** A narrowed build (a pilot's cells, some states, the current archive): no line runs select. */
export const NARROWED_NO_SELECT =
  'This build started with flags the console can’t see (a pilot’s cells, some states, or building on the current archive), so nothing here runs select or the whole build again. Run those with the flags you started it with.';
/** A build recorded on another deployment than this console's: where to carry it on. */
export const machineElsewhere = (ran: 'production' | 'dev') =>
  `This build recorded on ${ran}, so you’ll carry it on from ${ran}’s console.`;
/** A console that can't say which deployment it is on. */
export const MACHINE_CONSOLE_UNKNOWN =
  'This console can’t tell which deployment it’s on, so it offers no command that runs a stage.';
export const PILOT_NEEDS_NAME =
  'A pilot’s stages need its name, and no row here carries it yet, so the run commands are left out.';

export const CHECKS_SECTION = 'Checks';
export const CHECK_NOT_RUN = 'Not run';
export const problemsWords = (n: number) =>
  n === 0 ? 'No problems' : `${n.toLocaleString('en-US')} ${n === 1 ? 'problem' : 'problems'}`;

export const AFTERWARDS = 'Afterwards';
export const ARCHIVE = 'Archive';
export const TILES_ADDRESSED = 'Tiles';
export const FLOWN = 'Flown';
export const CELLS_DATED = 'Cells dated';
export const OFF_SEASON = 'Off-season';
export const THE_REPORT = 'The report';
export const REPORT_OPEN = 'Open it on your laptop.';
export const offSeasonWords = (
  total: number,
  noLeafOn: number | null,
  allTurned: number | null,
) => {
  const parts = [
    ...(noLeafOn === null ? [] : [`${noLeafOn.toLocaleString('en-US')} with no summer flight`]),
    ...(allTurned === null ? [] : [`${allTurned.toLocaleString('en-US')} turned`]),
  ];
  return [`${total.toLocaleString('en-US')} ${total === 1 ? 'cell' : 'cells'}`, ...parts].join(
    ' · ',
  );
};
export const OFF_SEASON_WHY = { noLeafOn: 'No summer flight', allTurned: 'Turned' } as const;
export const OFF_SEASON_KEYS = 'Their keys';
export const KEYS_NOT_REPORTED = 'Their keys weren’t reported';
export const MAPS_NOT_YET =
  'The console’s maps don’t draw this archive yet. Pointing them at it is the next piece of work.';

/** A day as Afterwards writes a flight: "2 Jun 2018" — the calendar day it names, in no zone. */
export const dayWords = calendarDayMonthYear;
export const flownWords = (first: string, last: string) => `${dayWords(first)} – ${dayWords(last)}`;

/** Decimal gigabytes, as the write rate's megabytes are (10⁹ bytes): "262", "112". */
export function gbFigure(bytes: number): string {
  const gb = bytes / 1e9;
  return gb >= 10 ? Math.round(gb).toLocaleString('en-US') : gb.toFixed(1);
}
export const sizeWords = (bytes: number) => `${gbFigure(bytes)} GB`;

// ── What to watch: the full run's first hours ──────────────────────────────────────────────────

/** One thing to watch while a stage runs: what to read, what trips it, what to do, and the command. */
export type WatchItem = {
  key: string;
  title: string;
  watch: string;
  trips: string;
  act: string;
  commands: readonly { comment: string; command: string }[];
};

/** Fly's log for an app: the console's own deployment's (the page's `flyAppFor`). */
export const flyLogs = (app: string) => `fly logs --app ${app}`;
/** The watch items' Fly log line as written here, on the default app; the page puts its own app in. */
export const FLY_LOGS = flyLogs(AERIAL_FLY_APP);
/**
 * The bucket the archive is uploaded to, as the laptop's rclone names it (its remote `r2`): the
 * console's own deployment's bucket (the page's `imageryBucketFor`), never a name written here.
 */
const rcloneBucket = (bucket: string) => `r2:${bucket}`;
/** The unfinished uploads' listing, on `bucket`. */
export const listUploads = (bucket: string) =>
  `rclone backend list-multipart-uploads ${rcloneBucket(bucket)}`;
/** The unfinished uploads' abort, on `bucket`: every upload older than an hour, so it destroys. */
export const cleanupUploads = (bucket: string) =>
  `rclone backend cleanup ${rcloneBucket(bucket)} -o max-age=1h`;

/** While tiles runs: the Planetary Computer, Fly's API, the slowest work tile. */
export const WATCH_TILES: readonly WatchItem[] = [
  {
    key: 'planetary-computer',
    title: 'Planetary Computer',
    watch:
      'Fly’s log for “STAC lookup failed”, “no usable SAS token” and “429”: 25 Machines asking for hours is more than the pilot ever did.',
    trips: 'Any work tile dying of them.',
    act: 'Stop the run in its terminal and run the tiles stage again with MAX_PARALLEL=15 in front. Finished work tiles stay done, and running Machines are waited for, not doubled.',
    commands: [{ comment: 'Fly’s log', command: FLY_LOGS }],
  },
  {
    key: 'fly-api',
    title: 'Fly’s API',
    watch: 'The terminal’s “FAILED to spawn” lines and its waits for room on Fly.',
    trips: 'More than a few percent of spawns failing.',
    act: 'Run the stage again with POLL_SECONDS=15 in front. A failed spawn is tried again next round.',
    commands: [],
  },
  {
    key: 'slowest-tile',
    title: 'The slowest work tile',
    watch: 'Each work tile’s timings, and Fly’s log for a worker exiting 124.',
    trips: 'Any work tile over 30 minutes, or any exit 124.',
    act: 'Read why it was slow, then raise AERIAL_TILE_DEADLINE before the next round.',
    commands: [{ comment: 'Fly’s log', command: FLY_LOGS }],
  },
];

/**
 * The quiet at which a stage reads late, in whole minutes — core's pace for it (`aerialStagePace`),
 * so *What to watch* moves with the gap when the first run's lines tune it.
 */
const lateMinutes = (stage: AerialBuildStage) =>
  Math.round(aerialStagePace(stage).lateAfterMs / 60_000);

/**
 * The phases no beat bounds, each estimated well under late and watched on the first run (the phase
 * doc's first hours, H6–H8): select's single long steps, the assembler's start before it decides,
 * and verify's directory reads, dates check and report.
 */
export const WATCH_SELECT_STEPS: WatchItem = {
  key: 'select-steps',
  title: 'The long steps, on the first run',
  watch:
    'The terminal’s select lines. The rule over the whole catalog, its check, the manifest and the contact sheet each run with no beat inside them, a minute or two each at most, as far as anyone knows.',
  trips: `Late here (${lateMinutes('select')} minutes quiet) while the terminal still shows one of those steps.`,
  act: 'Let it finish if the terminal is busy, and note how long the step took, so the stage’s pace can be set from it.',
  commands: [],
};

/** The assembler before its first beat (while assemble runs and nothing is written yet). */
export const WATCH_ASSEMBLER_START: WatchItem = {
  key: 'assembler-start',
  title: 'The assembler’s start, on the first run',
  watch:
    'Fly’s log. The Machine boots, reads every work tile’s index, draws the overviews and lays out the archive before its first beat: under ten minutes, by the estimate. The pilot’s whole assembly took 97 s.',
  trips: `Late here (${lateMinutes('assemble')} minutes quiet) before anything is written.`,
  act: 'Read Fly’s log first: a Machine that’s still reading is working. Your laptop gives up by itself after 30 quiet minutes, and the Machine stops itself after 20 minutes with no progress of its own.',
  commands: [{ comment: 'Fly’s log', command: FLY_LOGS }],
};

/** Verify's steps with no beat of their own (while verify runs). */
export const WATCH_VERIFY_STEPS: WatchItem = {
  key: 'verify-steps',
  title: 'Verify’s quiet steps, on the first run',
  watch:
    'The terminal’s verify lines. Reading the archive’s directories, the dates check and writing the report have no beat inside them: minutes each, by the estimate.',
  trips: `Late here (${lateMinutes('verify')} minutes quiet) while the terminal is still on one of them.`,
  act: 'Let it finish if the terminal is busy, and note how long the step took. Verify only reads, so it can always run again.',
  commands: [],
};

/** The assembler's pace (always while assemble runs). */
export const WATCH_PACE: WatchItem = {
  key: 'assembler-pace',
  title: 'The assembler’s pace',
  watch: 'The write rate in the stat above. The pilot wrote 47.5 MB/s.',
  trips: 'Under about 25 MB/s, which is about three hours for the region.',
  act: 'Let it finish, and look into why before the next build (its two dedicated cores, or R2). At the end, compare its peak memory with the Machine’s 4 GB.',
  commands: [{ comment: 'Fly’s log', command: FLY_LOGS }],
};

/**
 * Unfinished uploads (while assemble runs, and after it failed), on `bucket`, the console's own
 * deployment's; with none (a console that can't tell, a build recorded elsewhere, a bucket the
 * server couldn't name) the two rclone lines are left out, so no console aborts another's uploads.
 */
export const watchUploads = (campaign: string, bucket: string | null): WatchItem => ({
  key: 'unfinished-uploads',
  title: 'Unfinished uploads',
  watch:
    'After a failed assembly only: a Machine that dies mid-upload leaves its parts in the bucket until the bucket aborts them.',
  trips: 'Any listed after a failed assembly.',
  act: 'Abort them only while no assembler is up for any build that may be assembling: the cleanup aborts every upload older than an hour, a running assembly’s included.',
  commands: [
    ...(bucket === null ? [] : [{ comment: 'List what’s left', command: listUploads(bucket) }]),
    {
      comment: 'Is an assembler up? (it must print none)',
      command: `scripts/aerial/spawn.sh status ${campaign}`,
    },
    ...(bucket === null
      ? []
      : [
          {
            comment: 'Abort what was left, only with no assembler up',
            command: cleanupUploads(bucket),
          },
        ]),
  ],
});

/** The outcome's failures: "12 stored · 11/602/745, 11 more". */
export const failuresWords = (stored: number, first: string | null, more: number) =>
  [
    `${stored.toLocaleString('en-US')} stored`,
    ...(first === null
      ? []
      : [more > 0 ? `${first}, ${more.toLocaleString('en-US')} more` : first]),
  ].join(' · ');
export const FAILURES = 'Failures';
export const FAILURES_NONE = 'None';
export const NO_COUNTS = 'No counts reported yet';
export const lastFlush = (clock: string) => `Last flush ${clock}`;

// ── Outcome: each count a stage writes, named ──────────────────────────────────────────────────

/** A verify check's problems count, by check (core's `AERIAL_VERIFY_CHECKS`). */
const CHECK_PROBLEMS: Readonly<Record<string, string>> = {
  archive: 'Archive problems',
  counts: 'Count problems',
  copies: 'Copy problems',
  'spot reads': 'Bad spot reads',
  dates: 'Date problems',
  'pmtiles show': 'Reader problems',
};

/**
 * **Every count a stage writes, as *Outcome* labels it** — one map, so a key is never shown raw
 * (*Spotreads problems*, *Counts work tiles read*) and never two ways. Each fits the outcome's
 * label column on one line. Core's `AERIAL_COUNTS` and verify's problem counts must all be here
 * (`aerialModel.test.ts`' *every count named*); the rest are the other counts the stages write
 * today. A key the map doesn't know (a stage that grew a count) still reads as words:
 * {@link countLabel} humanizes it.
 */
export const COUNT_LABELS: Readonly<Record<string, string>> = {
  // select
  [AERIAL_COUNTS.cells]: 'Cells',
  frames: 'Frames',
  [AERIAL_COUNTS.workTiles]: 'Work tiles',
  [AERIAL_COUNTS.workTilesCut]: 'Work tiles cut',
  [AERIAL_COUNTS.offSeasonNoLeafOn]: 'No summer flight',
  [AERIAL_COUNTS.offSeasonAllTurned]: 'Leaves turned',
  [AERIAL_COUNTS.thumbnailsScored]: 'Thumbnails done',
  [AERIAL_COUNTS.thumbnailsToScore]: 'Thumbnails',
  items: 'Catalog frames',
  droppedCoarse: 'Too coarse',
  droppedExcluded: 'Left out by hand',
  droppedOutsideState: 'Outside its state',
  foliageStruck: 'Foliage flagged',
  picks: 'Cells picked',
  pickedLeafOn: 'Summer picks',
  pickedOffSeason: 'Off-season picks',
  scored: 'Cloud scores',
  unscored: 'No cloud score',
  cloudCandidates: 'Cloudy picks',
  cloudFallbackCandidates: 'Cloudy fallbacks',
  noCandidate: 'No usable frame',
  partial: 'Partial cells',
  borderCells: 'Border cells',
  // tiles
  [AERIAL_COUNTS.landed]: 'Landed',
  [AERIAL_COUNTS.outstanding]: 'Still to land',
  [AERIAL_COUNTS.rounds]: 'Rounds',
  [AERIAL_COUNTS.round]: 'Round',
  [AERIAL_COUNTS.machinesUp]: 'Machines up',
  [AERIAL_COUNTS.machinesUpAt]: 'Counted at',
  // assemble
  [AERIAL_COUNTS.workTilesRead]: 'Work tiles read',
  [AERIAL_COUNTS.archiveBytes]: 'Archive bytes',
  [AERIAL_COUNTS.bytesWritten]: 'Bytes written',
  [AERIAL_COUNTS.zoomWriting]: 'Writing zoom',
  [AERIAL_COUNTS.writeMBps]: 'Write rate, MB/s',
  [AERIAL_COUNTS.tilesAddressed]: 'Tiles addressed',
  [AERIAL_COUNTS.cellsDated]: 'Cells dated',
  [AERIAL_COUNTS.flights]: 'Flights',
  [AERIAL_COUNTS.peakRssMb]: 'Peak memory, MB',
  overviewTiles: 'Overview tiles',
  indexBytes: 'Index bytes',
  indexGzipBytes: 'Index, gzipped',
  manifestBytes: 'Manifest bytes',
  tileEntries: 'Tile entries',
  tileContents: 'Distinct tiles',
  leafDirectories: 'Leaf directories',
  workTilesCopied: 'Copied over',
  workTilesEmpty: 'Empty work tiles',
  tilesCopied: 'Tiles copied',
  // verify
  [AERIAL_COUNTS.countsWorkTilesRead]: 'Counted so far',
  [AERIAL_COUNTS.countsWorkTiles]: 'Work tiles',
  [AERIAL_COUNTS.copiedWorkTilesRead]: 'Copies read back',
  [AERIAL_COUNTS.compared]: 'Spot reads',
  spotReadsRead: 'Spot reads done',
  copiedBytesRead: 'Bytes read back',
  addressed: 'Tiles addressed',
  expected: 'Tiles in sources',
  missing: 'Tiles missing',
  unexplained: 'Stray tiles',
  overviews: 'Overview tiles',
  bytes: 'Archive bytes',
  leaves: 'Leaf directories',
  undatedTiles: 'Undated tiles',
  seamsSampled: 'Seams sampled',
  cellsUnder99: 'Cells under 99%',
  ...Object.fromEntries(
    AERIAL_VERIFY_CHECKS.map((c) => [
      aerialCheckCountName(c.check),
      CHECK_PROBLEMS[c.check] ?? `${c.label} problems`,
    ]),
  ),
};

/** A timing's step (`<step>Seconds`, the assembler's laps). */
const TIMING_WORDS: Readonly<Record<string, string>> = {
  indexes: 'Indexes',
  index: 'Date index',
  overviews: 'Overviews',
  layout: 'Layout',
  write: 'Writing',
  publish: 'Publishing',
};

/**
 * A count's *Outcome* label: {@link COUNT_LABELS}, then the keys a stage builds from a pattern —
 * select's frames per state (`itemsNY`), the tiles per zoom (assemble's `zoom17Tiles`, verify's
 * `zoom17`), the assembler's timings (`writeSeconds`) — and any other key humanized.
 */
export function countLabel(name: string): string {
  // Own keys only: a count named like an object's built-in (`constructor`, `toString`) is a word.
  if (Object.hasOwn(COUNT_LABELS, name)) return COUNT_LABELS[name] as string;
  const state = /^items([A-Z]{2})$/.exec(name);
  if (state) return `Frames in ${state[1]}`;
  const zoom = /^zoom(\d+)(Tiles)?$/.exec(name);
  if (zoom) return `Zoom ${zoom[1]} tiles`;
  const timing = /^([a-z]+)Seconds$/.exec(name);
  if (timing) {
    const step = timing[1] as string;
    return `${Object.hasOwn(TIMING_WORDS, step) ? TIMING_WORDS[step] : humanize(step)} (s)`;
  }
  return humanize(name);
}
