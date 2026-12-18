import type { Doc, Id } from '@skating/convex/dataModel';
import { type RunLivenessInput, runLiveness, stepsOfPipeline } from '@skating/core';

import type { LivenessRule } from '../liveness';
import type { RunRowView } from '../machineryTypes';
import type { AfterwardsView } from '../runs/afterwardsModel';
import type { RunEventView, RunView } from '../runs/runViews';
import type { EnrichmentHeadView, EnrichmentStepsView } from './enrichmentModel';

/**
 * **Board 6.3, as fixtures** — for stories and tests only (the fixtures-stay-in-stories rule). The
 * board's clock: Monday 12 October 2026, 14:12 in New York. The failed depth load is the board's
 * (*Load survey depths · VT*, Saturday 22:02 → 22:14, three lakes refused in the last batch, over the
 * read limit); the head is the board's figures (24,953 listed); the ladder's bodies are the board's
 * rungs. Ids are 32 characters, as the URL keeps them.
 */

export const ZONE = 'America/New_York';
const MIN = 60_000;
/** 12 Oct 2026 in New York (EDT, UTC−4). */
const oct = (d: number, h: number, m: number, s = 0) => Date.UTC(2026, 9, d, h + 4, m, s);
const sep = (d: number, h: number, m: number) => Date.UTC(2026, 8, d, h + 4, m);
const aug = (d: number, h: number, m: number) => Date.UTC(2026, 7, d, h + 4, m);

/** 14:12 EDT, Monday 12 October 2026. */
export const NOW = oct(12, 14, 12);

export const runId = (n: number) => `e${String(n).padStart(31, '0')}` as Id<'importRuns'>;

/**
 * The stories' stall rule: core's own, now that the enrichment loads have their gaps — so a kind
 * with none (elevation, wind) reads *open, no set pace* here as it will on the page.
 */
export const FIXTURE_RULE: LivenessRule = (run: RunLivenessInput, now: number) =>
  runLiveness(run, now);

// ── The head ────────────────────────────────────────────────────────────────────────────────

/** The board's rungs: bodies whose stored depth comes from each source (6,039 with a depth). */
export const BY_SOURCE: NonNullable<EnrichmentHeadView['depthBySource']> = {
  operator: 3,
  state_agency: 1_964,
  cslap: 212,
  lagos_us: 1_120,
  alsc_1987: 186,
  hydrolakes_reported: 61,
  hydrolakes_modeled: 1_402,
  globathy: 1_051,
  osm_tag: 40,
};

/** Every row counted: the board's figures. */
export const HEAD_WHOLE: EnrichmentHeadView = {
  listed: 24_953,
  counted: 24_953,
  elevation: 24_834,
  wind: 11_114,
  depth: 6_039,
  contours: 2_287,
  waiting: 58,
  depthBySource: BY_SOURCE,
  driftRunsHere: true,
};

/** The counts filling (the drift repair a day and a half in): no figure is drawn yet. */
export const HEAD_COUNTING: EnrichmentHeadView = {
  listed: 24_953,
  counted: 12_400,
  elevation: null,
  wind: null,
  depth: null,
  contours: null,
  waiting: 58,
  depthBySource: null,
  driftRunsHere: true,
};

/** Counting on a deployment where the drift repair doesn't run (B07 §2.3): nothing promised. */
export const HEAD_COUNTING_NOT_HERE: EnrichmentHeadView = {
  ...HEAD_COUNTING,
  driftRunsHere: false,
};

/** Nothing counted yet. */
export const HEAD_NONE: EnrichmentHeadView = {
  listed: null,
  counted: null,
  elevation: null,
  wind: null,
  depth: null,
  contours: null,
  waiting: null,
  depthBySource: null,
  driftRunsHere: true,
};

// ── The list ────────────────────────────────────────────────────────────────────────────────

const finished = { state: 'finished' } as const;

type Facts = { step: string; pipeline: string };

function row(
  n: number,
  facts: Facts,
  title: string,
  startedAt: number,
  headline: { name: string; value: number } | null,
  extra: Partial<RunRowView> = {},
): RunRowView {
  return {
    id: runId(n),
    kind: 'pass',
    title,
    campaignId: null,
    status: 'succeeded',
    liveness: finished,
    dryRun: false,
    marked: false,
    scope: null,
    startedAt,
    finishedAt: startedAt + 12 * MIN,
    line: { kind: 'pass', headline },
    ...facts,
    ...extra,
  } as RunRowView;
}

export const FAILED_LOAD_ID = runId(1);
export const RUNNING_ELEVATION_ID = runId(20);
export const STALLED_ACCESS_ID = runId(21);

/**
 * An open run by core's own rule: a running elevation snapshot (a kind with no set pace, so it reads
 * *open*, never on time or stalled), and a put-ins load gone quiet (stalled).
 */
const running = (
  n: number,
  facts: Facts,
  title: string,
  startedAt: number,
  progressAt: number,
  kind: string,
) =>
  row(n, facts, title, startedAt, null, {
    status: 'running',
    finishedAt: null,
    liveness: runLiveness({ kind, status: 'running', progressAt }, NOW),
    livenessInputs: { self: { kind, status: 'running', progressAt }, passes: [] },
  });

/** Board 6.3's runs, newest first, with a running and a stalled one on top. */
export const BOARD_ROWS: RunRowView[] = [
  running(
    20,
    { step: 'Elevation snapshot', pipeline: 'elevation' },
    '3DEP snapshot (archive)',
    oct(12, 13, 40),
    oct(12, 14, 11, 30),
    'elevation',
  ),
  running(
    21,
    { step: 'Put-ins', pipeline: 'access' },
    'put-in candidates',
    oct(12, 12, 50),
    oct(12, 13, 20),
    'access_put_ins',
  ),
  row(
    1,
    { step: 'Depth load', pipeline: 'depth' },
    'lake depth join · VT',
    oct(10, 22, 2),
    { name: 'updated', value: 64 },
    { status: 'failed' },
  ),
  row(
    2,
    { step: 'State-agency depths', pipeline: 'depth' },
    'state-agency max depth',
    oct(10, 21, 58),
    {
      name: 'withMaxDepth',
      value: 67,
    },
  ),
  row(3, { step: 'Region stats', pipeline: 'regionStats' }, 'region stats', oct(9, 10, 0), {
    name: 'statesWritten',
    value: 5,
  }),
  row(4, { step: 'Elevation load', pipeline: 'elevation' }, '3DEP elevation', oct(7, 9, 30), {
    name: 'updated',
    value: 212,
  }),
  row(5, { step: 'Archive fetch', pipeline: 'archive' }, 'nhd · VT archive', oct(6, 8, 15), {
    name: 'bytes',
    value: 1_932,
  }),
  row(
    6,
    { step: 'Map summary backfill', pipeline: 'derived' },
    'body summary backfill',
    oct(5, 11, 0),
    {
      name: 'written',
      value: 24_953,
    },
  ),
  row(7, { step: 'Build contours', pipeline: 'contours' }, 'bathymetry build', sep(28, 16, 0), {
    name: 'built',
    value: 2_287,
  }),
  row(8, { step: 'Put-ins', pipeline: 'access' }, 'put-in candidates', sep(18, 15, 30), {
    name: 'inserted',
    value: 1_204,
  }),
  row(9, { step: 'Parking', pipeline: 'access' }, 'parking areas', sep(18, 15, 0), {
    name: 'inserted',
    value: 2_910,
  }),
  row(10, { step: 'Wind roses', pipeline: 'wind' }, 'winter wind roses', sep(16, 14, 0), {
    name: 'updated',
    value: 11_114,
  }),
  row(11, { step: 'Mirror', pipeline: 'archive' }, 'r2 mirror · lake-depth', aug(4, 9, 0), null),
  row(12, { step: 'Depth load', pipeline: 'depth' }, 'lake depth join', aug(3, 20, 0), {
    name: 'updated',
    value: 8_517,
  }),
  row(
    13,
    { step: 'Depth load', pipeline: 'depth' },
    'lake depth join',
    aug(2, 20, 0),
    { name: 'updated', value: 61 },
    { status: 'failed' },
  ),
];

// ── A run ───────────────────────────────────────────────────────────────────────────────────

const READ_CAP = 'Too many bytes read in a single function execution (limit: 16 MB)';

/** The board's failed depth load: 64 of 67 lakes written, the last batch over the read limit. */
export function failedLoadDoc(over: Partial<Doc<'importRuns'>> = {}): Doc<'importRuns'> {
  return {
    _id: FAILED_LOAD_ID,
    _creationTime: oct(10, 22, 2),
    kind: 'lake_depth',
    label: 'lake depth join · VT state-agency depths',
    listedIn: 'enrichment',
    deployment: 'dev',
    isProd: false,
    status: 'failed',
    startedAt: oct(10, 22, 2),
    finishedAt: oct(10, 22, 14, 3),
    progressAt: oct(10, 22, 14, 3),
    counts: [
      { name: 'updated', value: 64 },
      { name: 'sourceLakes', value: 67 },
      { name: 'unmatched', value: 0 },
      { name: 'batchesApplied', value: 8 },
      { name: 'batchesFailed', value: 1 },
      { name: 'ladder.state_agency', value: 41 },
      { name: 'ladder.lagos_us', value: -29 },
      { name: 'ladder.alsc_1987', value: -4 },
      { name: 'ladder.hydrolakes_modeled', value: -8 },
    ],
    stages: [
      {
        name: 'load',
        input: 'scripts/bathymetry/.scratch/state-agency-depths.ndjson',
        counts: [
          { name: 'updated', value: 64 },
          { name: 'sourceLakes', value: 67 },
        ],
      },
    ],
    failures: [
      { stage: 'load', key: 'vt-anr/champlain-main', reason: READ_CAP },
      { stage: 'load', key: 'vt-anr/memphremagog', reason: 'Same batch' },
      { stage: 'load', key: 'vt-anr/bomoseen', reason: 'Same batch' },
    ],
    failuresTotal: 3,
    error: '1 batch failed: Too many bytes read in a single function execution',
    ...over,
  } as Doc<'importRuns'>;
}

/** The same load run from a laptop that hadn't pulled: no `ladder.*` counts. */
export function noLadderDoc(): Doc<'importRuns'> {
  const doc = failedLoadDoc();
  return { ...doc, counts: doc.counts.filter((c) => !c.name.startsWith('ladder.')) };
}

/** A run view as `machineryRuns.run` answers, by the stories' rule. */
export function enrichmentView(
  doc: Doc<'importRuns'>,
  now: number = NOW,
  extra: Partial<RunView> = {},
): RunView {
  const input: RunLivenessInput = {
    kind: doc.kind,
    status: doc.status,
    ...(doc.progressAt !== undefined && { progressAt: doc.progressAt }),
    ...(doc.markedFailed !== undefined && { markedFailed: true }),
  };
  const open = doc.status === 'running' && doc.markedFailed === undefined;
  return {
    doc,
    dryRun: false,
    liveness: FIXTURE_RULE(input, now),
    livenessInputs: open ? { self: input, passes: [] } : null,
    parent: null,
    marked: null,
    waiting: null,
    campaignToo: null,
    ...extra,
  };
}

export const failedLoadView = (now: number = NOW) => enrichmentView(failedLoadDoc(), now);
export const noLadderView = (now: number = NOW) => enrichmentView(noLadderDoc(), now);

/** A put-ins load that went quiet 52 minutes ago: stalled by the stories' rule. */
export function stalledAccessView(now: number = NOW): RunView {
  return enrichmentView(
    {
      _id: STALLED_ACCESS_ID,
      _creationTime: oct(12, 12, 50),
      kind: 'access_put_ins',
      label: 'put-in candidates',
      listedIn: 'enrichment',
      deployment: 'dev',
      isProd: false,
      status: 'running',
      startedAt: oct(12, 12, 50),
      progressAt: oct(12, 13, 20),
      counts: [{ name: 'inserted', value: 611 }],
      stages: [{ name: 'load', input: 'scripts/etl/.scratch/access/put-ins.ndjson' }],
      failures: [],
      failuresTotal: 0,
    } as Doc<'importRuns'>,
    now,
  );
}

/** A running elevation snapshot, its last report thirty seconds ago. */
export function runningElevationView(now: number = NOW): RunView {
  return enrichmentView(
    {
      _id: RUNNING_ELEVATION_ID,
      _creationTime: oct(12, 13, 40),
      kind: 'elevation',
      label: '3DEP snapshot (archive)',
      listedIn: 'enrichment',
      deployment: 'dev',
      isProd: false,
      status: 'running',
      startedAt: oct(12, 13, 40),
      progressAt: oct(12, 14, 11, 30),
      counts: [
        { name: 'fetched', value: 9_750 },
        { name: 'archived', value: 9_712 },
      ],
      stages: [],
      failures: [],
      failuresTotal: 0,
    } as Doc<'importRuns'>,
    now,
  );
}

/** The run a list row opens, in the board's frame. */
export function viewForRow(row: RunRowView): RunView {
  if (row.id === FAILED_LOAD_ID) return failedLoadView();
  if (row.id === STALLED_ACCESS_ID) return stalledAccessView();
  if (row.id === RUNNING_ELEVATION_ID) return runningElevationView();
  return enrichmentView(
    failedLoadDoc({
      _id: row.id,
      status: row.status,
      label: row.title,
      kind: 'lake_depth',
      failures: [],
      failuresTotal: 0,
      error: undefined,
    }),
  );
}

// ── Steps ───────────────────────────────────────────────────────────────────────────────────

/**
 * The depth pipeline's steps beside the failed load: every state the table draws — done, never
 * run, failed, no row recorded, running, late, this run (failed), stalled.
 */
export function depthSteps(current: Id<'importRuns'> = FAILED_LOAD_ID): EnrichmentStepsView {
  const quietFor = (minutes: number) => NOW - minutes * MIN;
  const open = (n: number, startedAt: number, progressAt: number) => ({
    runId: runId(n),
    status: 'running' as const,
    startedAt,
    inOut: null,
    failed: 0,
    recorded: true,
    livenessInputs: {
      self: { kind: 'lake_depth', status: 'running' as const, progressAt },
      passes: [],
    },
  });
  const by: Record<string, Partial<EnrichmentStepsView['rows'][number]> & Record<string, unknown>> =
    {
      'ALSC snapshot': {
        runId: runId(30),
        status: 'succeeded',
        startedAt: sep(20, 9, 0),
        inOut: '1,469 / 1,469',
        failed: 0,
      },
      'CSLAP snapshot': { runId: null, status: null, startedAt: null, inOut: null, failed: null },
      'NH bands snapshot': {
        runId: runId(31),
        status: 'failed',
        startedAt: oct(9, 18, 4),
        inOut: '0 / 412',
        failed: 1,
      },
      Transform: {
        recorded: false,
        runId: null,
        status: null,
        startedAt: null,
        inOut: null,
        failed: null,
      },
      'State-agency depths': open(32, oct(12, 14, 0), quietFor(1)),
      'Bay depths': open(33, oct(12, 13, 30), quietFor(8)),
      'Depth load': {
        runId: current,
        status: 'failed',
        startedAt: oct(10, 22, 2),
        inOut: '67 / 64',
        failed: 3,
      },
      'OSM depth tags': open(34, oct(12, 12, 0), quietFor(52)),
    };
  return {
    pipeline: 'depth',
    rows: stepsOfPipeline('depth').map((s) => ({
      step: s.step,
      does: s.does,
      runId: null,
      status: null,
      startedAt: null,
      inOut: null,
      failed: null,
      recorded: s.kind !== null,
      ...(by[s.step] ?? {}),
    })) as EnrichmentStepsView['rows'],
  };
}

// ── The log and Afterwards ──────────────────────────────────────────────────────────────────

/** The failed load's last lines, oldest first. */
export function failedLoadEvents(): RunEventView[] {
  const line = (seq: number, t: number, kind: string, text: string): RunEventView => ({
    seq,
    loggedAt: t,
    kind,
    text,
    dropped: null,
  });
  return [
    line(0, oct(10, 22, 2, 4), 'start', 'Run started · VT state-agency depths · dev'),
    line(1, oct(10, 22, 11, 47), 'flush', 'batch 7/9 written · 8 lakes'),
    line(2, oct(10, 22, 12, 58), 'flush', 'batch 8/9 written · 8 lakes'),
    line(
      3,
      oct(10, 22, 14, 2),
      'fail',
      'batch 9/9 · Too many bytes read in a single function execution',
    ),
    line(4, oct(10, 22, 14, 3), 'close', 'failed · 64 of 67 written · 3 failures stored'),
  ];
}

/** *Afterwards* after the failed load: the cells not asked (it failed), region stats from 9 Oct. */
export const AFTERWARDS_FAILED: AfterwardsView = {
  cells: { state: 'notInvalidating', completedAt: oct(11, 0, 4), requestedAt: null, why: null },
  regionStats: {
    lastRun: {
      runId: runId(3),
      status: 'succeeded',
      liveness: { state: 'finished' },
      livenessInputs: null,
      startedAt: oct(9, 10, 0),
      finishedAt: oct(9, 10, 6),
      statesWritten: 5,
    },
    command: 'pnpm --filter @skating/convex exec convex run regionStats:recompute',
  },
  catalog: { measuredOn: '2026-10-01', command: 'pnpm --filter @skating/etl measure-3dhp' },
};
