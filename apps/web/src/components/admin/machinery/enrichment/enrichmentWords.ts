import {
  type DepthSource,
  DRIFT_LAP_DAYS,
  driftLapDays,
  type EnrichmentPipeline,
  type EnrichmentRerun,
} from '@skating/core';

import { plural } from '@/lib/ages';

/**
 * **Every word Machinery › Enrichment says that no board supplied** (board 6.3 gave the page word,
 * its kicker, the head's five names, *Steps*, *Failures*, *Last lines*, *What to check*, *Depth on
 * file* and its columns), in one module for the copy pass. The run pages' shared words stay in
 * `runWords.ts`, the frame's in `machineryWords.ts`.
 *
 * **D3.** Coverage is a body with a figure *on file*, a depth is a stored figure from a named source:
 * nothing here says a body is measured, safe, ready or skateable, and nothing predicts anything.
 * The head counts records, never conditions.
 */

const n = (value: number) => value.toLocaleString('en-US');

// ── The head ────────────────────────────────────────────────────────────────────────────────

/** The page word's kicker (the board's). */
export const HEAD_KICKER = 'Loaders on your machine · runs recorded on Convex';
/** The head's link to the other laptop page (the board's *Corpus →*). */
export const TO_CORPUS = 'Corpus →';

export const ELEVATION = 'Elevation';
export const WIND = 'Wind rose';
export const DEPTH = 'Depth';
export const CONTOURS = 'Contours';
export const WAITING = 'Waiting';

export const PERCENT = '%';
export const BODIES = 'bodies';
export const ACTIVE_BODIES = 'active bodies';

/** A share's sub-line: "24,834 of 24,953 listed". */
export const ofListed = (count: number, listed: number) => `${n(count)} of ${n(listed)} listed`;
/** Depth's sub-line: "6,039 bodies · from 7 sources" (the sources that hold any). */
export const depthSub = (count: number, sources: number) =>
  `${plural(count, 'body', 'bodies')} · from ${plural(sources, 'source', 'sources')}`;
/** *Waiting*'s sub-line, and its link to the Bodies library with the facet applied. */
export const WAITING_SUB = 'Active, still missing elevation, wind or depth';
export const WAITING_LINK = 'See them in Bodies →';

/** A figure held back while the counts fill: never a partial count drawn as the corpus's. */
export const COUNTING_VALUE = '—';
export const COUNTING_SUB = 'Counting';
/** A lap of the library's drift repair, in words: *about a week*, *about 8 days*. */
const aboutDays = (days: number) => {
  const whole = Math.max(1, Math.round(days));
  return whole === 7 ? 'about a week' : `about ${plural(whole, 'day', 'days')}`;
};
/** Where the drift repair doesn't run (B07 §2.3): no promise the counts will fill. */
const NOT_HERE_TAIL =
  'The repair that reads every body again doesn’t run on this deployment, so the rest only fill in as bodies are refreshed for other reasons.';
/**
 * The note under the head while the counts fill. They fill as the library's drift repair reads every
 * body again, so where it runs they're whole within one of its laps (its length from the library's
 * size); where it doesn't, the note says so and promises nothing.
 */
export const countingNote = (counted: number, listed: number, driftRunsHere = true) =>
  `Counting · ${n(counted)} of ${n(listed)} bodies so far. ${
    driftRunsHere
      ? `The figures appear once every body is counted, within ${aboutDays(driftLapDays(listed))}.`
      : NOT_HERE_TAIL
  }`;
/** No counts at all yet (nothing read, or the counts' first fill hasn't begun). */
export const NOT_COUNTED_SUB = 'Not counted yet';
/** No count yet, so no size to time a lap by: the repair's own target lap. */
export const notCountedNote = (driftRunsHere = true) =>
  driftRunsHere
    ? `Nothing is counted yet. The figures fill in over ${aboutDays(DRIFT_LAP_DAYS)} as every body is read again.`
    : `Nothing is counted yet. ${NOT_HERE_TAIL}`;
export const HEAD_FAILED = 'The coverage counts didn’t load';

// ── The topics (the list's chip, the run's kicker) ──────────────────────────────────────────

export const PIPELINE_WORDS: Readonly<Record<EnrichmentPipeline, string>> = {
  depth: 'depth',
  elevation: 'elevation',
  wind: 'wind',
  contours: 'contours',
  access: 'access',
  regionStats: 'region stats',
  archive: 'archive',
  derived: 'derived',
};

/** A row whose step the server didn't send (an older read): the chip says so. */
export const TOPIC_NOT_RECORDED = 'not recorded';

// ── The run page ────────────────────────────────────────────────────────────────────────────

/** The run's kicker: "Depth · dev". */
export const runKicker = (pipeline: string | null, deployment: string) =>
  [pipeline === null ? null : pipeline.charAt(0).toUpperCase() + pipeline.slice(1), deployment]
    .filter((p) => p !== null)
    .join(' · ');
export const NO_STEP = 'A run no step records';

export const BATCHES = 'Batches';
export const BATCHES_UNIT = 'batches';
export const batchesSub = (failed: number) =>
  failed === 0 ? 'None failed' : `${plural(failed, 'batch', 'batches')} failed`;
/** A step's stat over its whole: "96% of them". */
export const shareSub = (count: number, of: number) =>
  of <= 0 ? `Of ${n(of)}` : `${Math.round((count / of) * 100)}% of ${n(of)}`;
export const NOT_RECORDED = 'Not recorded';
export const finishedRange = (from: string, to: string) => `${from} → ${to}`;

// ── Steps ───────────────────────────────────────────────────────────────────────────────────

export const STEPS = 'Steps';
export const stepsEnd = (pipeline: string) => `On your machine · ${pipeline}`;
export const STEPS_END_CONVEX = 'On Convex, started from your machine';
export const STEP = 'Step';
export const WHAT_IT_DOES = 'What it does';
export const STATE = 'State';
export const IN_OUT = 'In / out';
export const FAILED = 'Failed';
export const RAN = 'Ran';
export const COPY_STEP = (step: string) => `Copy the command for ${step}`;

/** A step's state, as the table's mono column writes it. */
export const STEP_STATE_WORDS = {
  done: 'done',
  failed: 'failed',
  marked: 'marked failed',
  running: 'running',
  /** Open, but its kind has no set pace (elevation, wind). */
  unpaced: 'open, no set pace',
  late: 'late',
  stalled: 'stalled',
  waiting: 'waiting',
  notRecorded: 'no heartbeat',
  never: 'no run yet',
  /** None among the step's newest runs read; an older one may exist. */
  older: 'none lately',
  noRow: 'no row recorded',
} as const;
export const STEPS_LOADING = 'Reading the other steps';
export const STEPS_FAILED = 'The other steps didn’t load';
export const STEPS_NONE = 'This run isn’t a step of a pipeline, so it has no steps to show.';
/** The step this run is, when its row is the table's. */
export const THIS_RUN = 'this run';

// ── What to check ───────────────────────────────────────────────────────────────────────────

export const WHAT_TO_CHECK = 'What to check';
export const CHECK_RERUN = 'A rerun';
export const CHECK_BATCH = 'The batch';
export const CHECK_THEN = 'Then';
export const CHECK_TERMINAL = 'The terminal';

export const RERUN_WORDS: Readonly<Record<EnrichmentRerun, string>> = {
  safe: 'Safe to repeat. It writes the same records again and leaves alone what’s already right. A rerun is a new run, not this one picked back up.',
  replaces:
    'It replaces the whole list each time, so let it run to the end. A run stopped partway leaves the list short until the next full run.',
  fetches:
    'It asks the provider again, so a rerun counts against that provider’s limits. Run it when the last fetch failed or the archive is out of date.',
};
export const BATCH_CAP =
  'A batch read past Convex’s 16 MB limit for one function. The same run with one record per batch should fit.';
export const TERMINAL_QUIET =
  'Is the process still alive? A sleeping laptop stops the reports without ending the run.';
/** What a step's write leaves to do after it (the region-stats line is under *Afterwards*). */
export const THEN_REGION_STATS =
  'Region stats still describe the figures from before this run until they’re worked out again. Their command is under Afterwards.';
export const THEN_COVERAGE =
  'Contour coverage is only as current as the last full run of its coverage step.';
export const THEN_PUT_INS = 'Load put-ins after parking: each put-in looks for its lot.';

// ── Depth on file ───────────────────────────────────────────────────────────────────────────

export const DEPTH_ON_FILE = 'Depth on file';
export const LADDER_END = 'By source, best first';
export const SOURCE = 'Source';
export const SHARE = 'Share';
export const LADDER_BODIES = 'Bodies';
export const LADDER_THIS_RUN = 'This run';
/** The share's tooltip: what the bar is a share of. */
export const shareTip = (total: number) =>
  `Of the ${n(total)} bodies with a depth on file, the share whose depth comes from this source`;
/** The short names the ladder's rungs wear, in the sources' order. */
export const RUNG_WORDS: Readonly<Record<DepthSource, string>> = {
  operator: 'Entered by staff',
  state_agency: 'State survey',
  cslap: 'CSLAP',
  lagos_us: 'LAGOS-US',
  alsc_1987: 'ALSC 1984–87',
  hydrolakes_reported: 'HydroLAKES, reported',
  hydrolakes_modeled: 'HydroLAKES, modeled',
  globathy: 'GLOBathy',
  osm_tag: 'OSM tag',
};
/** A rung's move in *This run*: "+41", "−29" (a true minus); nothing for a rung it left alone. */
export const move = (delta: number) =>
  delta === 0 ? '' : `${delta > 0 ? '+' : '−'}${n(Math.abs(delta))}`;
export const LADDER_NOT_RECORDED =
  'This run’s moves weren’t recorded. Its loader ran from a copy of the scripts from before they counted them.';
export const LADDER_COUNTING = 'Counting: the bodies per source appear once every body is counted.';
export const ladderMovesLabel = (rung: string, delta: string) => `${rung}: ${delta} this run`;

// ── Run it again ────────────────────────────────────────────────────────────────────────────

export const RUN_AGAIN = 'Run it again on your machine';
export const RUN_AGAIN_ONE_PER_BATCH =
  'One record per batch, so the batch that read too much fits.';
export const RUN_AGAIN_INPUT_MISSING =
  'The file this run read wasn’t recorded. Add the file’s path after the command.';
export const RUN_AGAIN_NO_COMMAND =
  'No single command runs this step: it’s started by another script, or runs on Convex.';
export const RUN_AGAIN_UNSAFE =
  'The recorded file name can’t be pasted safely into a terminal, so no command is printed. Run the step by hand with the file the run read.';

// ── The list and the route ──────────────────────────────────────────────────────────────────

export const NOTHING_OPEN_HINT = 'Choose a run to see its steps and its log.';
export const ON_CORPUS = 'That run is listed on Corpus, so it opened there.';
