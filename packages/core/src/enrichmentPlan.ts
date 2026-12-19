/**
 * **The enrichment steps** (B01-8d-2, D351, D352): what each run on Machinery › Enrichment is, as one
 * pure table, the way `corpusRunPlan` is the campaign's. Enrichment is everything that adds facts to
 * a body after the campaign has decided which bodies exist — depth, elevation, wind, contours,
 * access, region stats — and the leftovers that list beside them (archive fetches, mirrors, derived
 * walks; `runListings`' chips).
 *
 * - {@link ENRICHMENT_STEPS}: each step in pipeline order, the kind and label its writer records,
 *   what it does (in the page's words), the command to run it again from the repo's root, whether a
 *   rerun is safe, and the counts its run head draws. A step that records no row has `kind: null`
 *   (the *Steps* table reads *no row recorded* for it, Ma56).
 * - {@link stepOfRun}: which step a run is — several kinds have more than one writer (six
 *   `lake_depth`, two `elevation`, two `wind_climate`), told apart by their labels. A guard in
 *   `packages/guards` (`enrichmentLabels.test.ts`, L2's) reads each writer's `label:` and holds this
 *   table to it.
 * - The **coverage count keys** (D352): the Bodies library's stored counts gain, for a row counted
 *   under {@link COVERAGE_VERSION}, one key per enrichment a body has and one per depth source.
 * - The **ladder counts** (fork 3 (b)): a depth load's moves onto and off each rung, recorded in its
 *   run's counts as `ladder.<source>`.
 *
 * Words here are the page's: plain, and never a claim about the ice (D3) — a depth is a stored figure
 * from a named source, coverage is *on file*, never *measured*, *safe* or *ready*.
 */

import { type ConsoleTier, REGION_STATS_COMMAND, regionStatsCommand } from './corpusCommands';
import { DEPTH_SOURCES, type DepthSource } from './lakeDepth';

// ── The pipelines ────────────────────────────────────────────────────────────────────────────

/**
 * A run's topic on the page (the chip beside its state). `archive` and `derived` are the leftover
 * kinds' chips (`runListings.RUN_CHIPS`); every other is a pipeline of steps.
 */
export type EnrichmentPipeline =
  | 'depth'
  | 'elevation'
  | 'wind'
  | 'contours'
  | 'access'
  | 'regionStats'
  | 'archive'
  | 'derived';

/** The pipelines in the page's order. */
export const ENRICHMENT_PIPELINES: readonly EnrichmentPipeline[] = [
  'depth',
  'elevation',
  'wind',
  'contours',
  'access',
  'regionStats',
  'archive',
  'derived',
];

// ── The steps ────────────────────────────────────────────────────────────────────────────────

/** What a rerun of a step does: an idempotent upsert, a whole replacement, or provider calls. */
export type EnrichmentRerun = 'safe' | 'replaces' | 'fetches';

/**
 * One of a run head's stats read from the run's counts: `count`, over `of` when the step counts its
 * whole. The head draws a step's stats, then *Took* and *Failures*, which every run has.
 */
export interface EnrichmentStat {
  label: string;
  count: string;
  of?: string;
}

export interface EnrichmentStep {
  /** The step's name, unique across the table: what the page's *Steps* table and run head call it. */
  step: string;
  pipeline: EnrichmentPipeline;
  /** The `importRuns.kind` its writer records; `null` when it records no row. */
  kind: string | null;
  /**
   * The start of its writer's `label`, when the kind has more than one writer. Absent: every run of
   * the kind is this step (the first such step in table order).
   */
  labelPrefix?: string;
  /**
   * Its runs can't be told apart from another step's (same kind, same label shape), so
   * {@link stepOfRun} files them under that step, named here, and never returns this one.
   */
  filedUnder?: string;
  /** What it does, in a sentence. */
  does: string;
  /**
   * The command that runs it, typed from the repo's root, as dev's console offers it; `null` when no
   * single command does (the archive fetches have a writer in each of four packages; a derived walk
   * runs on Convex). Offered through {@link stepCommandOn}, which adds `--prod` on production's.
   */
  command: string | null;
  /** The command reads a file named on its line: *Run it again* adds the run's recorded input. */
  takesInput: boolean;
  /**
   * The command won't start without flags no run records (the transform's `--out` and sources):
   * nothing offers it bare to copy. A step that {@link takesInput} is never offered bare either.
   */
  needsFlags?: true;
  rerun: EnrichmentRerun;
  stats: readonly EnrichmentStat[];
}

/**
 * The command a step can be copied as on its own — typed from the repo's root and runnable as it
 * stands — or `null`: none, or one that needs the run's input file or flags no run records.
 */
export function bareCommandOf(step: EnrichmentStep): string | null {
  return step.takesInput || step.needsFlags === true ? null : step.command;
}

/**
 * A step's command on a console of `consoleTier` (D474): it is offered only for the deployment it
 * reaches. A step that records a row opens a deployment (`openTarget`, D473), so dev's console gets
 * the table's command, production's the `--prod` form (region stats' `call` takes the flag before
 * its function, as *Afterwards* prints it, by {@link regionStatsCommand}), and a console that can't
 * tell gets none. A step that records no row (`kind: null`: the transforms, the tiling) writes only
 * to the laptop and reaches no deployment, so its command is the same on every console.
 */
export function stepCommandOn(step: EnrichmentStep, consoleTier: ConsoleTier): string | null {
  if (step.command === null) return null;
  if (step.kind === null) return step.command;
  if (consoleTier === 'unknown') return null;
  if (consoleTier === 'dev') return step.command;
  return step.command === REGION_STATS_COMMAND
    ? regionStatsCommand('production')
    : `${step.command} --prod`;
}

/** {@link bareCommandOf} on a console of `consoleTier`, by {@link stepCommandOn}. */
export function bareCommandOn(step: EnrichmentStep, consoleTier: ConsoleTier): string | null {
  return bareCommandOf(step) === null ? null : stepCommandOn(step, consoleTier);
}

/** The steps, each pipeline's in the order they run, the pipelines in {@link ENRICHMENT_PIPELINES}' order. */
export const ENRICHMENT_STEPS: readonly EnrichmentStep[] = [
  // ── Depth ──
  {
    step: 'ALSC snapshot',
    pipeline: 'depth',
    kind: 'lake_depth',
    labelPrefix: 'ALSC 1984–87 morphometry (archive)',
    does: "Downloads the Adirondack Lakes Survey's pond depths to the laptop's archive.",
    command: 'pnpm --filter @skating/lake-depth snapshot-alsc',
    takesInput: false,
    rerun: 'fetches',
    stats: [{ label: 'Ponds archived', count: 'archived', of: 'listed' }],
  },
  {
    step: 'CSLAP snapshot',
    pipeline: 'depth',
    kind: 'lake_depth',
    labelPrefix: 'CSLAP lake mean depth (archive)',
    does: "Downloads New York's volunteer lake survey mean depths to the laptop's archive.",
    command: 'pnpm --filter @skating/lake-depth snapshot-cslap',
    takesInput: false,
    rerun: 'fetches',
    stats: [],
  },
  {
    step: 'NH bands snapshot',
    pipeline: 'depth',
    kind: 'lake_depth',
    labelPrefix: 'NH bathymetry depth bands (archive)',
    does: "Downloads New Hampshire's lake depth bands to the laptop's archive.",
    command: 'pnpm --filter @skating/lake-depth snapshot-nh-bands',
    takesInput: false,
    rerun: 'fetches',
    stats: [],
  },
  {
    step: 'Transform',
    pipeline: 'depth',
    kind: null,
    does: 'Joins the depth archives into the file the depth load reads. It records no run.',
    command: 'pnpm --filter @skating/lake-depth transform',
    takesInput: false,
    needsFlags: true,
    rerun: 'safe',
    stats: [],
  },
  {
    step: 'State-agency depths',
    pipeline: 'depth',
    kind: 'lake_depth',
    labelPrefix: 'state-agency max depth',
    does: "Reads each state survey's deepest point into a file for the depth load.",
    command: 'pnpm --filter @skating/bathymetry export-depths',
    takesInput: false,
    rerun: 'safe',
    stats: [{ label: 'Lakes with a max depth', count: 'withMaxDepth', of: 'archivedLakes' }],
  },
  {
    step: 'Bay depths',
    pipeline: 'depth',
    kind: 'lake_depth',
    labelPrefix: 'bay max depth',
    does: "Clips each bay's deepest point from the state surveys and writes it to the bay.",
    command: 'pnpm --filter @skating/bathymetry export-bay-depths',
    takesInput: false,
    rerun: 'safe',
    stats: [{ label: 'Bays written', count: 'written', of: 'bays' }],
  },
  {
    step: 'Depth load',
    pipeline: 'depth',
    kind: 'lake_depth',
    labelPrefix: 'lake depth join',
    does: "Matches each source lake to a body and keeps the best depth on file, by the sources' order.",
    command: 'pnpm --filter @skating/lake-depth load',
    takesInput: true,
    rerun: 'safe',
    stats: [{ label: 'Lakes written', count: 'updated', of: 'sourceLakes' }],
  },
  {
    step: 'OSM depth tags',
    pipeline: 'depth',
    kind: 'osm_depths',
    does: "Loads the depths mappers tagged in OpenStreetMap, the last rung of the sources' order.",
    command: 'pnpm --filter @skating/etl load-depths',
    // The loader refuses without its export (`load-depths <depths.ndjson>`); the run records it.
    takesInput: true,
    rerun: 'safe',
    stats: [{ label: 'Bodies written', count: 'updated', of: 'tagsRead' }],
  },
  // ── Elevation ──
  {
    step: 'Elevation snapshot',
    pipeline: 'elevation',
    kind: 'elevation',
    labelPrefix: '3DEP snapshot',
    does: "Asks USGS for each body's surface elevation and keeps the answers in the laptop's archive.",
    command: 'pnpm --filter @skating/lake-depth snapshot-elevation',
    takesInput: false,
    rerun: 'fetches',
    stats: [{ label: 'Readings archived', count: 'archived', of: 'fetched' }],
  },
  {
    step: 'Elevation load',
    pipeline: 'elevation',
    kind: 'elevation',
    labelPrefix: '3DEP elevation',
    does: "Writes the archived elevations to the bodies still missing one. It asks for the weather-cell sync when it's done.",
    command: 'pnpm --filter @skating/lake-depth load-elevation',
    takesInput: false,
    rerun: 'safe',
    stats: [{ label: 'Bodies written', count: 'updated', of: 'targets' }],
  },
  // ── Wind ──
  {
    step: 'Wind snapshot',
    pipeline: 'wind',
    kind: 'wind_climate',
    labelPrefix: 'WTK response archive',
    does: "Downloads winter wind records from NREL's Wind Toolkit to the laptop's archive, a few seconds apart for its daily quota.",
    command: 'pnpm --filter @skating/wind-climate snapshot',
    takesInput: false,
    rerun: 'fetches',
    stats: [],
  },
  {
    step: 'Wind roses',
    pipeline: 'wind',
    kind: 'wind_climate',
    labelPrefix: 'winter wind roses',
    does: 'Builds each body’s winter wind rose and windy hours from the archive and writes them.',
    command: 'pnpm --filter @skating/wind-climate derive',
    takesInput: false,
    rerun: 'safe',
    stats: [{ label: 'Bodies written', count: 'updated', of: 'qualified' }],
  },
  // ── Contours ──
  {
    step: 'Contour sources',
    pipeline: 'contours',
    kind: 'raw_archive',
    // Recorded as an archive fetch (`<source> archive`), the same label shape as every other
    // package's, so its runs are filed under *Archive fetch*; the *Steps* table can't tell this
    // step's run from another package's archive (Ma62).
    filedUnder: 'Archive fetch',
    does: "Downloads the state lake surveys to the laptop's archive.",
    command: 'pnpm --filter @skating/bathymetry snapshot',
    takesInput: false,
    rerun: 'fetches',
    stats: [],
  },
  {
    step: 'Join',
    pipeline: 'contours',
    kind: 'bathymetry_join',
    does: 'Matches each surveyed lake to a body.',
    command: 'pnpm --filter @skating/bathymetry join',
    takesInput: false,
    rerun: 'safe',
    stats: [{ label: 'Lakes matched', count: 'matched', of: 'archivedLakes' }],
  },
  {
    step: 'Build contours',
    pipeline: 'contours',
    kind: 'bathymetry_build',
    does: "Turns the surveys' soundings and contours into lines the map can draw.",
    command: 'pnpm --filter @skating/bathymetry build-contours',
    takesInput: false,
    rerun: 'safe',
    stats: [{ label: 'Lakes built', count: 'built', of: 'candidates' }],
  },
  {
    step: 'Tile',
    pipeline: 'contours',
    // `bathymetry_tiles` is a kind with no writer: `tile.sh` records nothing (Ma56).
    kind: null,
    does: 'Packs the contour lines into map tiles. It records no run.',
    command: 'pnpm --filter @skating/bathymetry tile',
    takesInput: false,
    rerun: 'safe',
    stats: [],
  },
  {
    step: 'Coverage',
    pipeline: 'contours',
    kind: 'bathymetry_coverage',
    does: 'Marks which bodies have contours on file. It adds the new ones before it clears the old, so a run stopped partway never leaves the list short.',
    command: 'pnpm --filter @skating/bathymetry coverage',
    takesInput: false,
    rerun: 'safe',
    stats: [{ label: 'Bodies with contours', count: 'contouredBodies' }],
  },
  // ── Access ──
  {
    step: 'Access transform',
    pipeline: 'access',
    kind: null,
    does: 'Finds parking and put-ins near each body and asks OpenRouteService for the walk between them. It records no run.',
    command: 'pnpm --filter @skating/etl access-transform',
    takesInput: false,
    rerun: 'fetches',
    stats: [],
  },
  {
    step: 'Parking',
    pipeline: 'access',
    kind: 'access_parking',
    does: 'Loads the parking areas the transform found.',
    command: 'pnpm --filter @skating/etl load-access parking',
    takesInput: true,
    rerun: 'safe',
    stats: [],
  },
  {
    step: 'Put-ins',
    pipeline: 'access',
    kind: 'access_put_ins',
    does: 'Loads the put-in candidates the transform found. Load parking first.',
    command: 'pnpm --filter @skating/etl load-access put-ins',
    takesInput: true,
    rerun: 'safe',
    stats: [],
  },
  // ── Region stats ──
  {
    step: 'Region stats',
    pipeline: 'regionStats',
    kind: 'region_stats',
    does: "Works out each state's spread of depth, elevation and size from every listed body. One run reads every body.",
    command: REGION_STATS_COMMAND,
    takesInput: false,
    rerun: 'safe',
    stats: [
      { label: 'States written', count: 'statesWritten' },
      { label: 'Bodies read', count: 'bodiesRead' },
    ],
  },
  // ── The leftovers ──
  {
    step: 'Archive fetch',
    pipeline: 'archive',
    kind: 'raw_archive',
    does: "Downloads a source to the laptop's archive, for a later step to read.",
    command: null,
    takesInput: false,
    rerun: 'fetches',
    stats: [],
  },
  {
    step: 'Mirror',
    pipeline: 'archive',
    kind: 'r2_mirror',
    does: 'Copies an archive to its private storage bucket.',
    command: null,
    takesInput: false,
    rerun: 'safe',
    stats: [],
  },
  {
    step: 'Map summary backfill',
    pipeline: 'derived',
    kind: 'body_summary_backfill',
    does: "Rebuilds every body's map summary card on Convex.",
    command: null,
    takesInput: false,
    rerun: 'safe',
    stats: [],
  },
  // The summer aerial's stages list on their own Machinery entry, not here (B05-3, D365).
];

/**
 * Which step a run is: the first step of its kind whose `labelPrefix` starts its label, or that has
 * none; `null` for a kind no step records (a corpus kind, `bathymetry_tiles`). A step `filedUnder`
 * another is never the answer: a `raw_archive` run is always *Archive fetch*.
 */
export function stepOfRun(run: { kind: string; label: string }): EnrichmentStep | null {
  for (const step of ENRICHMENT_STEPS) {
    if (step.kind === null || step.kind !== run.kind || step.filedUnder !== undefined) continue;
    if (step.labelPrefix === undefined || run.label.startsWith(step.labelPrefix)) return step;
  }
  return null;
}

/** A pipeline's steps, in the order they run. */
export function stepsOfPipeline(pipeline: EnrichmentPipeline): EnrichmentStep[] {
  return ENRICHMENT_STEPS.filter((s) => s.pipeline === pipeline);
}

// ── Coverage in the library's stored counts (D352) ──────────────────────────────────────────

/**
 * The version of the coverage keys a library row was counted under (`bodyLibraryRows.coverageV`).
 * A row without it was never counted under them, so its footprint claims none of them; a refresh
 * stamps it and the count deltas then add it, once.
 */
export const COVERAGE_VERSION = 1;

/** Every row counted under the coverage keys: the head reads *Counting* while this is short. */
export const COVER_COUNTED_KEY = 'cover:counted';

/** A count key for one enrichment a body has on file. */
export const COVER_KEYS = {
  depth: 'cover:depth',
  elevation: 'cover:elevation',
  wind: 'cover:wind',
  contours: 'cover:contours',
} as const;

/** An enrichment the head counts. */
export type CoverField = keyof typeof COVER_KEYS;

/** The count key for the bodies whose stored depth comes from `source`: `depth:cslap`. */
export const depthSourceKey = (source: DepthSource) => `depth:${source}`;

/** Every coverage count key (14): counted, the four enrichments, and the nine depth sources. */
export const COVERAGE_COUNT_KEYS: readonly string[] = [
  COVER_COUNTED_KEY,
  ...Object.values(COVER_KEYS),
  ...DEPTH_SOURCES.map(depthSourceKey),
];

// ── The ladder's moves (fork 3 (b)) ─────────────────────────────────────────────────────────

/**
 * What a depth write did to the ladder, per source: `+1` for each body that moved onto the rung,
 * `-1` for each that moved off. What `waterBodies:matchAndImportDepths` and `importDepths` return
 * as `ladder` (a rung nothing moved on is left out).
 */
export type LadderMoves = Partial<Record<DepthSource, number>>;

/** The prefix of a depth run's ladder counts: `ladder.cslap`. */
export const LADDER_COUNT_PREFIX = 'ladder.';

/** The run count a depth load sums a source's moves into. */
export const ladderCountName = (source: DepthSource) => `${LADDER_COUNT_PREFIX}${source}`;

/**
 * A run's ladder moves from its counts, or `null` when it recorded none (a run from a laptop that
 * hadn't pulled, or one that isn't a depth load): the *This run* column reads *not recorded*.
 */
export function ladderOfCounts(
  counts: readonly { name: string; value: number }[],
): LadderMoves | null {
  const out: LadderMoves = {};
  let any = false;
  for (const source of DEPTH_SOURCES) {
    const found = counts.find((c) => c.name === ladderCountName(source));
    if (found === undefined) continue;
    any = true;
    out[source] = found.value;
  }
  return any ? out : null;
}
