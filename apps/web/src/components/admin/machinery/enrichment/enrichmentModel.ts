import type { api } from '@skating/convex/api';
import {
  bareCommandOn,
  type ConsoleTier,
  corpusElsewhere,
  DEPTH_SOURCES,
  type DepthSource,
  ENRICHMENT_STEPS,
  type EnrichmentPipeline,
  type EnrichmentStep,
  ladderOfCounts,
  pageOfKind,
  pasteSafe,
  type RunListing,
  shellWord,
  stepCommandOn,
  stepOfRun,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { historyWhen } from '../../shell/consoleTime';
import { CORE_RULE, type LivenessRule } from '../liveness';
import type { LivenessView, RunRowView } from '../machineryTypes';
import { corpusState } from '../runs/diagnosisFacts';
import { DIAGNOSIS_FAILURES, type DiagnosisFacts } from '../runs/diagnosisPrompt';
import { clock, count, humanize } from '../runs/runFormat';
import type { RunChip } from '../runs/runRows';
import { CORPUS_LOOK, type RowLook } from '../runs/runRows';
import type { RunView } from '../runs/runViews';
import * as W from './enrichmentWords';

/**
 * **Machinery › Enrichment's one view model** — every mapping from what the server sends (the
 * head's counts, the run list's rows, a run, its *Steps*) to what the page draws, pure, with the
 * clock passed in. The read shapes are derived from `api`, so a change in a read is a type error
 * here, and every field the server may add later is read in this file alone:
 *
 * - a list row's **`step`** and **`pipeline`** (`machineryRuns.listPage` on Enrichment): a row
 *   without them (an old fixture, a kind no step records) wears *not recorded*;
 * - a *Steps* row's **`liveness`**, **`livenessInputs`** and **`marked`**: an open step's state is
 *   re-read from its inputs at the page's clock, by core's one rule, since `steps` takes no clock.
 *
 * Core's tables (`ENRICHMENT_STEPS`, `stepOfRun`, `ladderOfCounts`, `pageOfKind`) say what a run is;
 * nothing here guesses it from a label. Nothing here says anything about the ice (D3): a figure is
 * *on file* from a named source, never measured, safe or ready.
 */

// ── The read shapes ─────────────────────────────────────────────────────────────────────────

export type EnrichmentHeadView = FunctionReturnType<typeof api.machineryEnrichment.head>;
export type EnrichmentStepsView = FunctionReturnType<typeof api.machineryEnrichment.steps>;
export type EnrichmentStepRowView = EnrichmentStepsView['rows'][number];

// ── The list ────────────────────────────────────────────────────────────────────────────────

/** A list row's step and topic, as the server names them; `null` for each it didn't send. */
export function rowFacts(row: RunRowView): {
  step: string | null;
  pipeline: EnrichmentPipeline | null;
} {
  return { step: row.step ?? null, pipeline: row.pipeline ?? null };
}

/** A topic chip: the pipeline's word, or a dashed *not recorded*. */
export function topicChip(pipeline: EnrichmentPipeline | null): RunChip {
  return pipeline === null
    ? { label: W.TOPIC_NOT_RECORDED, tone: 'dim' }
    : { label: W.PIPELINE_WORDS[pipeline], tone: 'default' };
}

/**
 * Enrichment's rows: the step's name for the title (the row's own label when the server sent no
 * step), and the topic chip — *depth*, *elevation*, …, and for the leftover kinds their *archive* or
 * *derived* chip (core's `RUN_CHIPS`, which are exactly those two pipelines; a test holds them).
 */
export const ENRICHMENT_LOOK: RowLook = {
  title: (row) => rowFacts(row).step ?? CORPUS_LOOK.title(row),
  kind: (row) => topicChip(rowFacts(row).pipeline),
};

// ── The head ────────────────────────────────────────────────────────────────────────────────

export type HeadModel =
  /** No answer yet (loading, or a failed read: the toast says so). */
  | { state: 'unread' }
  /** No counts at all yet. `driftRunsHere`: whether the repair that fills them runs here (B07 §2.3). */
  | { state: 'notCounted'; waiting: number | null; driftRunsHere: boolean }
  /** The counts are filling: their figures are held back until every listed body is counted. */
  | {
      state: 'counting';
      counted: number;
      listed: number;
      waiting: number | null;
      driftRunsHere: boolean;
    }
  | {
      state: 'whole';
      listed: number;
      elevation: number;
      wind: number;
      depth: number;
      contours: number;
      waiting: number | null;
      /** The depth sources that hold any body. */
      sources: number;
    };

/**
 * The head's state. **Never a partial count drawn as a total** (the founder's ruling): the four
 * coverage figures are drawn only once `counted` has reached `listed`; until then the head reads
 * *Counting · N of M*. *Waiting* is a count the library kept before the coverage keys, so it is
 * whole whenever it is sent.
 */
export function headModel(head: EnrichmentHeadView | undefined): HeadModel {
  if (head === undefined) return { state: 'unread' };
  const { listed, counted, waiting } = head;
  // An older server's answer doesn't say: the repair ran everywhere before B07.
  const driftRunsHere = head.driftRunsHere !== false;
  if (listed === null) return { state: 'notCounted', waiting, driftRunsHere };
  const c = counted ?? 0;
  // Nothing counted is never whole, even against an empty library (fast-check's listed 0, counted null).
  if (
    counted === null ||
    c < listed ||
    head.elevation === null ||
    head.wind === null ||
    head.depth === null ||
    head.contours === null
  ) {
    return { state: 'counting', counted: Math.min(c, listed), listed, waiting, driftRunsHere };
  }
  const sources =
    head.depthBySource === null
      ? 0
      : Object.values(head.depthBySource).filter((v) => (v ?? 0) > 0).length;
  return {
    state: 'whole',
    listed,
    elevation: head.elevation,
    wind: head.wind,
    depth: head.depth,
    contours: head.contours,
    waiting,
    sources,
  };
}

/** A share in tenths of a percent, floored (99.96 % never reads 100.0 %): "99.5". */
export function percentOf(part: number, whole: number): string {
  if (whole <= 0) return '0';
  const tenths = Math.floor((part / whole) * 1000);
  return (Math.min(1000, Math.max(0, tenths)) / 10).toFixed(1);
}

/** Two heads are the same answer (the paced read draws only a change). */
export function sameHead(a: EnrichmentHeadView, b: EnrichmentHeadView): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ── A run ───────────────────────────────────────────────────────────────────────────────────

type Doc = RunView['doc'];

/** The step a run is (core's `stepOfRun`), or `null` for a run no step records. */
export const stepOf = (doc: Pick<Doc, 'kind' | 'label'>): EnrichmentStep | null =>
  stepOfRun({ kind: doc.kind, label: doc.label });

/**
 * The page a run lists on: its stored `listedIn`; a campaign's pass (a row with a parent) on Corpus,
 * where it draws in its campaign; else its kind's page (an old row not yet re-listed).
 */
export function listingOfRun(
  doc: Pick<Doc, 'kind' | 'listedIn' | 'parentRunId'>,
): RunListing | null {
  if (doc.listedIn !== undefined) return doc.listedIn;
  if (doc.parentRunId !== undefined) return 'corpus';
  return pageOfKind(doc.kind);
}

const countOf = (doc: Pick<Doc, 'counts'>, name: string): number | null =>
  doc.counts.find((c) => c.name === name)?.value ?? null;

export type RunStat = {
  key: string;
  label: string;
  /** `null`: the run didn't count it. */
  value: number | null;
  of: number | null;
  sub: string;
};

/** The run head's step stats (core's `stats`), then *Batches* where the loader counts them. */
export function runStats(doc: Pick<Doc, 'counts'>, step: EnrichmentStep | null): RunStat[] {
  const out: RunStat[] = (step?.stats ?? []).map((s) => {
    const value = countOf(doc, s.count);
    const of = s.of === undefined ? null : countOf(doc, s.of);
    return {
      key: s.count,
      label: s.label,
      value,
      of,
      sub: value === null ? W.NOT_RECORDED : of === null ? '' : W.shareSub(value, of),
    };
  });
  const applied = countOf(doc, 'batchesApplied');
  if (applied !== null) {
    const failed = countOf(doc, 'batchesFailed') ?? 0;
    out.push({
      key: 'batches',
      label: W.BATCHES,
      value: applied,
      of: applied + failed,
      sub: W.batchesSub(failed),
    });
  }
  return out;
}

/** A failure or error that names Convex's read limit for one function. */
const READ_CAP = /too many bytes read|read limit|16 ?MB|bytes read in a single function/i;

/** Whether the run's error or a stored failure names the read limit. */
export function hitReadCap(doc: Pick<Doc, 'failures' | 'error'>): boolean {
  if (doc.error !== undefined && READ_CAP.test(doc.error)) return true;
  return doc.failures.some((f) => READ_CAP.test(f.reason));
}

/** The flag that runs a depth load one record per batch. */
const ONE_PER_BATCH = '--batch=1';

export type RunAgainModel =
  | { kind: 'command'; comment: string; command: string; notes: string[] }
  | { kind: 'none'; reason: string };

/**
 * *Run it again on your machine*: the step's command from the repo's root (core's), with the input
 * file the run recorded (`stages[].input`, the last one) when the step reads one, and one record per
 * batch when the run hit the read limit (the depth load's batch flag; the board's `grep` of the
 * failing keys is never printed: the keys are the source's, and the file isn't always recorded).
 * Every line passes core's paste check, or nothing is printed.
 *
 * Offered only on the console of the deployment the run recorded on (`isProd`), with `--prod` on
 * production's, by core's one rule (D474): a run copied to dev by a refresh, or a console that can't
 * tell which deployment it's on, gets the reason instead.
 */
export function runAgainModel(
  doc: Pick<Doc, 'stages' | 'failures' | 'error' | 'isProd'>,
  step: EnrichmentStep | null,
  consoleTier: ConsoleTier,
): RunAgainModel {
  if (step === null || step.command === null)
    return { kind: 'none', reason: W.RUN_AGAIN_NO_COMMAND };
  const elsewhere = corpusElsewhere(doc.isProd ? 'production' : 'dev', consoleTier, 'step');
  if (elsewhere !== null) return { kind: 'none', reason: elsewhere };
  const command = stepCommandOn(step, consoleTier);
  if (command === null) return { kind: 'none', reason: W.RUN_AGAIN_NO_COMMAND };
  const words = [command];
  const notes: string[] = [];
  if (step.takesInput) {
    const input = [...doc.stages].reverse().find((s) => s.input !== undefined)?.input;
    if (input === undefined) notes.push(W.RUN_AGAIN_INPUT_MISSING);
    else words.push(shellWord(input));
  }
  const cap = step.step === 'Depth load' && hitReadCap(doc);
  if (cap) words.push(ONE_PER_BATCH);
  const line = words.join(' ');
  const comment = cap ? W.RUN_AGAIN_ONE_PER_BATCH : W.RERUN_WORDS[step.rerun];
  if (!pasteSafe([{ comment, command: line }])) return { kind: 'none', reason: W.RUN_AGAIN_UNSAFE };
  return { kind: 'command', comment, command: line, notes };
}

/**
 * The steps whose writes change a body's depth or elevation, the figures region stats are worked out
 * from. The archive snapshots and the exports write only to the laptop (and the bay depths to bays),
 * so they leave region stats as they were.
 */
const REGION_STATS_INPUTS: ReadonlySet<string> = new Set([
  'Depth load',
  'OSM depth tags',
  'Elevation load',
]);

/** *What to check*: the rerun's safety, the read limit when it was hit, what's left after, the terminal while quiet. */
export function checksOf(
  doc: Pick<Doc, 'failures' | 'error'>,
  step: EnrichmentStep | null,
  quiet: boolean,
): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  if (quiet) rows.push({ label: W.CHECK_TERMINAL, value: W.TERMINAL_QUIET });
  if (hitReadCap(doc)) rows.push({ label: W.CHECK_BATCH, value: W.BATCH_CAP });
  if (step !== null) rows.push({ label: W.CHECK_RERUN, value: W.RERUN_WORDS[step.rerun] });
  const then =
    step === null
      ? null
      : REGION_STATS_INPUTS.has(step.step)
        ? W.THEN_REGION_STATS
        : step.step === 'Coverage'
          ? W.THEN_COVERAGE
          : step.step === 'Parking'
            ? W.THEN_PUT_INS
            : null;
  if (then !== null) rows.push({ label: W.CHECK_THEN, value: then });
  return rows;
}

/**
 * When a closed run ran, as the board's *Took* sub-line writes it: "22:02 → 22:14" today, "Sat 22:02
 * → 22:14" this past week, "3 Oct 22:02 → 22:14" before.
 */
export function tookRange(start: number, end: number, now: number, timeZone?: string): string {
  const day = historyWhen(start, now, timeZone);
  const from = clock(start, timeZone);
  return W.finishedRange(day === from ? from : `${day} ${from}`, clock(end, timeZone));
}

// ── Steps ───────────────────────────────────────────────────────────────────────────────────

export type StepTone = 'fg' | 'live' | 'warn' | 'bad' | 'quiet' | 'dim';

export type StepRowModel = {
  step: string;
  does: string;
  state: { words: string; tone: StepTone };
  inOut: string;
  failed: string;
  ran: string;
  command: string | null;
  /** The run the page shows. */
  current: boolean;
  /** Never run, or a step that records no row. */
  dim: boolean;
};

/** A step's state from its newest run, at the page's clock. */
function stepState(
  row: EnrichmentStepRowView,
  now: number,
  rule: LivenessRule,
): StepRowModel['state'] {
  if (!row.recorded) return { words: W.STEP_STATE_WORDS.noRow, tone: 'dim' };
  if (row.runId === null || row.status === null) {
    // The search stopped at its bound: an older run may exist, so never *no run yet*.
    return row.searchedAll === false
      ? { words: W.STEP_STATE_WORDS.older, tone: 'dim' }
      : { words: W.STEP_STATE_WORDS.never, tone: 'dim' };
  }
  if (row.marked) return { words: W.STEP_STATE_WORDS.marked, tone: 'bad' };
  if (row.status === 'failed') return { words: W.STEP_STATE_WORDS.failed, tone: 'bad' };
  if (row.status === 'succeeded') return { words: W.STEP_STATE_WORDS.done, tone: 'quiet' };
  const inputs = row.livenessInputs;
  return liveState(inputs !== null ? rule(inputs.self, now) : row.liveness);
}

/** A running run's words and tone by its liveness (no verdict sent: *running*). */
function liveState(liveness: LivenessView | null): StepRowModel['state'] {
  switch (liveness?.state) {
    case 'late':
      return { words: W.STEP_STATE_WORDS.late, tone: 'warn' };
    case 'stalled':
      return { words: W.STEP_STATE_WORDS.stalled, tone: 'bad' };
    case 'waiting':
      return { words: W.STEP_STATE_WORDS.waiting, tone: 'warn' };
    case 'notRecorded':
      return { words: W.STEP_STATE_WORDS.notRecorded, tone: 'warn' };
    case 'running':
      return liveness.expectedMs === null
        ? { words: W.STEP_STATE_WORDS.unpaced, tone: 'dim' }
        : { words: W.STEP_STATE_WORDS.running, tone: 'live' };
    default:
      return { words: W.STEP_STATE_WORDS.running, tone: 'live' };
  }
}

/** The page's own run, by the liveness the page already re-read (so the table and the head agree). */
function currentState(
  doc: Pick<Doc, 'status'>,
  marked: boolean,
  liveness: LivenessView,
): StepRowModel['state'] {
  if (marked) return { words: W.STEP_STATE_WORDS.marked, tone: 'bad' };
  if (doc.status === 'failed') return { words: W.STEP_STATE_WORDS.failed, tone: 'bad' };
  if (doc.status === 'succeeded') return { words: W.STEP_STATE_WORDS.done, tone: 'quiet' };
  return liveState(liveness);
}

/**
 * The *Steps* table: each step of the run's pipeline (the server's rows, in the plan's order), its
 * state, in / out, failures and when it ran, and the command to copy where core gives one on this
 * console's tier (`--prod` on production's, none on one that can't tell for a step that records).
 * The row that is this run reads the page's own verdict.
 */
export function stepRows(
  steps: EnrichmentStepsView,
  current: { doc: Pick<Doc, '_id' | 'status'>; marked: boolean; liveness: LivenessView },
  now: number,
  consoleTier: ConsoleTier,
  timeZone?: string,
  rule: LivenessRule = CORE_RULE,
): StepRowModel[] {
  return steps.rows.map((row) => {
    const isCurrent = row.runId !== null && row.runId === current.doc._id;
    const state = isCurrent
      ? currentState(current.doc, current.marked, current.liveness)
      : stepState(row, now, rule);
    const plan = ENRICHMENT_STEPS.find((s) => s.step === row.step);
    return {
      step: row.step,
      does: row.does,
      state,
      inOut: row.inOut ?? '',
      failed: row.failed === null ? '' : count(row.failed),
      ran: row.startedAt === null ? '' : historyWhen(row.startedAt, now, timeZone),
      // Copied bare only where it runs as it stands; *Run it again* fills this run's own input.
      command: plan === undefined ? null : bareCommandOn(plan, consoleTier),
      current: isCurrent,
      dim: !row.recorded || row.runId === null,
    };
  });
}

// ── Depth on file ───────────────────────────────────────────────────────────────────────────

export type Rung = {
  source: DepthSource;
  label: string;
  /** `null` while the counts fill. */
  bodies: number | null;
  /** The share of every body with a depth, 0–1; `null` while the counts fill. */
  share: number | null;
  /** This run's moves onto (+) and off (−) the rung; `null` when not recorded or not shown. */
  move: number | null;
};

export type LadderModel = {
  rungs: Rung[];
  /** Every body with a depth on file; `null` while the counts fill. */
  total: number | null;
  /**
   * The counts are filling (or haven't begun), so *Bodies* waits for them: what the note under the
   * ladder says. `false` while the head is unread (on its way, or a failed read the toast says).
   */
  counting: boolean;
  /** Whether the *This run* column is drawn: the two depth writes that move the ladder. */
  showMoves: boolean;
  /** The run recorded its moves (`ladder.<source>` counts). */
  movesRecorded: boolean;
};

/** The steps whose writes move a body up or down the depth ladder. */
const LADDER_STEPS: ReadonlySet<string> = new Set(['Depth load', 'OSM depth tags']);

/** Whether a run's page draws *Depth on file*: a run of a depth step. */
export const showsLadder = (step: EnrichmentStep | null) => step?.pipeline === 'depth';

/**
 * *Depth on file*: the nine rungs best first (`DEPTH_SOURCES`), each its bodies from the library's
 * stored counts (`head.depthBySource`, only once the counts are whole), its share of every body with
 * a depth, and *This run*'s moves from the run's counts (core's `ladderOfCounts`; *not recorded*
 * for a run whose loader didn't count them).
 */
export function ladderModel(
  head: HeadModel,
  bySource: EnrichmentHeadView['depthBySource'] | undefined,
  doc: Pick<Doc, 'counts'>,
  step: EnrichmentStep | null,
): LadderModel {
  const whole = head.state === 'whole' && bySource !== null && bySource !== undefined;
  const total = whole
    ? DEPTH_SOURCES.reduce(
        (sum, s) => sum + ((bySource as Partial<Record<DepthSource, number>>)[s] ?? 0),
        0,
      )
    : null;
  const showMoves = step !== null && LADDER_STEPS.has(step.step);
  const moves = showMoves ? ladderOfCounts(doc.counts) : null;
  return {
    rungs: DEPTH_SOURCES.map((source) => {
      const bodies = whole
        ? ((bySource as Partial<Record<DepthSource, number>>)[source] ?? 0)
        : null;
      return {
        source,
        label: W.RUNG_WORDS[source],
        bodies,
        share: bodies === null || total === null || total === 0 ? null : bodies / total,
        move: moves === null ? null : (moves[source] ?? 0),
      };
    }),
    total,
    counting: head.state === 'counting' || head.state === 'notCounted',
    showMoves,
    movesRecorded: moves !== null,
  };
}

// ── The diagnosis prompt ────────────────────────────────────────────────────────────────────

/** The package a step's command runs in (`@skating/lake-depth`), or `null` for none. */
function packageOf(step: EnrichmentStep | null): string | null {
  return step?.command?.match(/--filter (@skating\/[\w-]+)/)?.[1] ?? null;
}

/**
 * An Enrichment run's facts for the diagnosis prompt: what ran (the step and its label), where (the
 * laptop's package, recording to the deployment), the state (a mark by role, never a name), the
 * error, the failures as key and reason, the counts, and *What to check*. No person is named.
 */
export function enrichmentRunFacts(
  view: Pick<RunView, 'doc' | 'marked' | 'waiting'>,
  liveness: LivenessView,
  timeZone?: string,
): DiagnosisFacts {
  const { doc } = view;
  const step = stepOf(doc);
  const pkg = packageOf(step);
  const deployment = doc.isProd ? 'production' : doc.deployment;
  const ended = doc.status !== 'running' || view.marked !== null;
  const quiet =
    !ended &&
    (liveness.state === 'late' ||
      liveness.state === 'stalled' ||
      liveness.state === 'waiting' ||
      liveness.state === 'notRecorded');
  return {
    what:
      step === null
        ? `the enrichment run "${doc.label}"`
        : `the ${step.step} step of the ${W.PIPELINE_WORDS[step.pipeline]} enrichment ("${doc.label}")`,
    where:
      pkg === null
        ? `my laptop, recording to the ${deployment} deployment`
        : `my laptop (${pkg}), recording to the ${deployment} deployment`,
    state: corpusState(
      liveness,
      doc.status,
      view.marked,
      view.waiting,
      doc.startedAt,
      doc.finishedAt ?? null,
      timeZone,
    ),
    error: doc.error ?? null,
    failures: doc.failures
      .slice(0, DIAGNOSIS_FAILURES)
      .map((f) => ({ key: f.key ?? null, reason: `${f.stage}: ${f.reason}` })),
    failuresTotal: doc.failuresTotal,
    counts: doc.counts.map((c) => ({ name: humanize(c.name), value: c.value })),
    check: checksOf(doc, step, quiet).map((r) => `${r.label}: ${r.value}`),
  };
}
