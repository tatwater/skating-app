/**
 * **A summer aerial build, read whole from its stage rows** (B05-3, D365): one pure module for what
 * Machinery › Summer aerial draws of a build — which stage a run is, the build's state, each stage's
 * headline facts, and the commands to type on the laptop — read the same way by the server
 * (`machineryAerial.build`) and the page, so the two can't disagree.
 *
 * A build is a campaign id (`naip-<YYYYMMDD>`, a pilot's `naip-pilot-<YYYYMMDD>`) and the
 * `importRuns` rows its stages wrote under it: no parent row (G-11). `run-aerial.sh` always runs the
 * same four stages, so the page draws all four whatever was run. Verify writes an `aerial_assemble`
 * row like assemble's, told apart by its label alone ({@link aerialStageOf}): no new run kind.
 *
 * **Re-runs.** Each stage's newest row (by start) is the stage; earlier attempts are kept under it.
 * A later stage's newest row *counts* only if it started after the newest row of every earlier stage
 * that has one: tiles cut before the last select ran from an older selection, so they read *earlier*
 * rather than done ({@link aerialBuildState}). An attempt left open that a later run of its stage
 * outlived and finished is *abandoned* and no longer holds the build ({@link aerialAbandoned}, D370).
 *
 * The facts here are numbers and states, never words: the page owns every word. The few strings
 * that are here — what each stage does, the checks' names, the commands' comments, the refused note
 * — are the page's, plain and never a claim about the ice (D3: this is a summer photograph's build).
 */

import type { CopyCommand } from './corpusCommands';
import { aerialRebuildCommand } from './naipManifest';
import {
  RUN_LATE_FACTOR,
  RUN_QUIET_MS,
  RUN_STALLED_FACTOR,
  type RunLiveness,
  runLiveness,
} from './runLiveness';

const MINUTE = 60_000;

// ── The campaign ───────────────────────────────────────────────────────────────────────────────

/** A build's campaign id, as `spawn.sh` and `parseStageArgs` take it. */
export const AERIAL_CAMPAIGN_ID = /^naip-(pilot-)?\d{8}$/;

/** Whether `id` is a summer aerial campaign id (`naip-YYYYMMDD` or `naip-pilot-YYYYMMDD`). */
export function isAerialCampaignId(id: string): boolean {
  return AERIAL_CAMPAIGN_ID.test(id);
}

/** Whether a campaign id is a pilot's (its runs write under the pilot's prefix). */
export function isAerialPilotCampaign(id: string): boolean {
  return isAerialCampaignId(id) && id.startsWith('naip-pilot-');
}

/**
 * The stamp `spawn.sh` names a build's Machines with: the campaign without `naip-`, a pilot's
 * `pilot-` shortened to `p` (`naip-pilot-20261127` → `p20261127`). Throws on anything that isn't a
 * campaign id: a stamp for a wrong id would select another build's Machines.
 */
export function aerialStamp(campaign: string): string {
  if (!isAerialCampaignId(campaign)) {
    throw new Error(`${JSON.stringify(campaign)} is not a summer aerial campaign id`);
  }
  return campaign.slice('naip-'.length).replace(/^pilot-/, 'p');
}

/**
 * A build's Machines by name, as `spawn.sh` names them: each work tile's `aerial-<stamp>-<x>-<y>`
 * and the assembler's `aerial-asm-<stamp>`. Never another build's, nor the winter pump's
 * (`granule-…`). The same source is the stop command's `jq` test.
 */
export function aerialMachinePattern(campaign: string): RegExp {
  return new RegExp(`^aerial-(asm-)?${aerialStamp(campaign)}(-|$)`);
}

// ── The stages ─────────────────────────────────────────────────────────────────────────────────

/** A build's stages, in the order `run-aerial.sh` runs them (not `cleanup`, never part of a build). */
export type AerialBuildStage = 'select' | 'tiles' | 'assemble' | 'verify';

/** The run kinds the stages record. */
export type AerialStageKind = 'aerial_select' | 'aerial_tiles' | 'aerial_assemble';

export const AERIAL_STAGE_KINDS: readonly AerialStageKind[] = [
  'aerial_select',
  'aerial_tiles',
  'aerial_assemble',
];

/** The start of the assemble stage's label (`assemble <campaign>`). */
export const AERIAL_ASSEMBLE_LABEL_PREFIX = 'assemble ';
/** The start of verify's label (`verify <campaign>`): verify records the assemble kind. */
export const AERIAL_VERIFY_LABEL_PREFIX = 'verify ';

export interface AerialBuildStageInfo {
  stage: AerialBuildStage;
  kind: AerialStageKind;
  /** The start of its row's label, where its kind has two writers; `null` for one writer. */
  labelPrefix: string | null;
  /** What it does, for the page's *Stages* table. */
  does: string;
}

/** The four stages, in order. */
export const AERIAL_BUILD_STAGES: readonly AerialBuildStageInfo[] = [
  {
    stage: 'select',
    kind: 'aerial_select',
    labelPrefix: null,
    does: 'Picks the summer frames for every cell from the NAIP catalog.',
  },
  {
    stage: 'tiles',
    kind: 'aerial_tiles',
    labelPrefix: null,
    does: 'Cuts the picked frames into map tiles, on Fly Machines.',
  },
  {
    stage: 'assemble',
    kind: 'aerial_assemble',
    labelPrefix: AERIAL_ASSEMBLE_LABEL_PREFIX,
    does: 'Puts the tiles together into one archive and dates every cell, on one Fly Machine.',
  },
  {
    stage: 'verify',
    kind: 'aerial_assemble',
    labelPrefix: AERIAL_VERIFY_LABEL_PREFIX,
    does: 'Checks the archive against what was cut, and every cell’s flight date.',
  },
];

const STAGE_ORDER: readonly AerialBuildStage[] = AERIAL_BUILD_STAGES.map((s) => s.stage);

/** A stage's place in the build, 0–3. */
export const aerialStageIndex = (stage: AerialBuildStage): number => STAGE_ORDER.indexOf(stage);

/** The kind a stage records. */
export function aerialKindOf(stage: AerialBuildStage): AerialStageKind {
  return (AERIAL_BUILD_STAGES.find((s) => s.stage === stage) as AerialBuildStageInfo).kind;
}

/**
 * **Which stage a run is**, or `null` for a run that isn't one: its kind, and for the assemble kind
 * its label — `verify …` is verify, `assemble …` assemble, anything else neither (as core's
 * `stepOfRun` files it, from the same prefixes). Total: never throws, never calls verify assemble.
 */
export function aerialStageOf(run: { kind: string; label: string }): AerialBuildStage | null {
  for (const info of AERIAL_BUILD_STAGES) {
    if (info.kind !== run.kind) continue;
    if (info.labelPrefix === null || run.label.startsWith(info.labelPrefix)) return info.stage;
  }
  return null;
}

/** A pilot's name, from a stage label that ends ` (pilot <name>)`; `null` for none. */
export function aerialPilotOfLabel(label: string): string | null {
  return /\(pilot ([a-z0-9]+(?:-[a-z0-9]+)*)\)$/.exec(label)?.[1] ?? null;
}

// ── The names the stages write and the page reads ──────────────────────────────────────────────

/**
 * Every count a stage writes that the page reads, spelled once so the scripts and the page can't
 * spell one two ways. The new ones (B05-3) are written by the stages from B05-3's record on:
 * `thumbnailsScored`/`thumbnailsToScore` (select), `round`/`machinesUp`/`machinesUpAt` (tiles),
 * `writeMBps` (assemble, only from {@link aerialWriteRate}), `countsWorkTilesRead`/`countsWorkTiles`
 * (verify).
 *
 * `machinesUpAt` is a time, not a count: the laptop's clock (ms since the epoch) when Fly's listing
 * last answered, written with `machinesUp` and only then — a listing that fails leaves both as they
 * were while the heartbeat moves on, so the row's `progressAt` can't time the count.
 */
export const AERIAL_COUNTS = {
  // select
  cells: 'cells',
  workTiles: 'workTiles',
  workTilesCut: 'workTilesCut',
  offSeasonNoLeafOn: 'offSeasonNoLeafOn',
  offSeasonAllTurned: 'offSeasonAllTurned',
  thumbnailsScored: 'thumbnailsScored',
  thumbnailsToScore: 'thumbnailsToScore',
  // tiles
  landed: 'landed',
  outstanding: 'outstanding',
  rounds: 'rounds',
  round: 'round',
  machinesUp: 'machinesUp',
  machinesUpAt: 'machinesUpAt',
  // assemble
  workTilesRead: 'workTilesRead',
  archiveBytes: 'archiveBytes',
  bytesWritten: 'bytesWritten',
  zoomWriting: 'zoomWriting',
  writeMBps: 'writeMBps',
  tilesAddressed: 'tilesAddressed',
  cellsDated: 'cellsDated',
  flights: 'flights',
  peakRssMb: 'peakRssMb',
  // verify
  countsWorkTilesRead: 'countsWorkTilesRead',
  countsWorkTiles: 'countsWorkTiles',
  copiedWorkTilesRead: 'copiedWorkTilesRead',
  compared: 'compared',
} as const;

/**
 * The note a stage's failed close carries when it **refused** after its row opened (select's
 * catalog-side refusals, the assembler's relayed refusal): the page says *Refused*, not *Failed*.
 * Matched whole. A refusal before the row opened writes nothing (G-16).
 */
export const AERIAL_REFUSED_NOTE = 'refused: the stage stopped itself, and the error says why';

/** Whether a row's notes mark it refused. */
export const isAerialRefused = (notes: readonly string[] | null | undefined): boolean =>
  notes?.includes(AERIAL_REFUSED_NOTE) ?? false;

/** Verify's close: `flown <first day> to <last day>`, from the date index's flights. */
export const AERIAL_FLOWN_NOTE_PREFIX = 'flown ';
/** Select's close, one per reason: `off-season noLeafOn: <key>, <key>, …`. */
export const AERIAL_OFF_SEASON_NOTE_PREFIX = 'off-season ';
/** Verify's close: `report <path>`. */
export const AERIAL_REPORT_NOTE_PREFIX = 'report ';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The flown note: `flown 2018-06-02 to 2025-08-14`. Throws on a day that isn't `YYYY-MM-DD`. */
export function aerialFlownNote(first: string, last: string): string {
  if (!DAY.test(first) || !DAY.test(last)) {
    throw new Error(`flown days must be YYYY-MM-DD: ${first}, ${last}`);
  }
  return `${AERIAL_FLOWN_NOTE_PREFIX}${first} to ${last}`;
}

/** The flight days from a row's notes, or `null` when none says them. */
export function aerialFlownOf(
  notes: readonly string[] | null | undefined,
): { first: string; last: string } | null {
  for (const note of notes ?? []) {
    const m = /^flown (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})$/.exec(note);
    if (m) return { first: m[1] as string, last: m[2] as string };
  }
  return null;
}

/** Why a cell took an off-season frame, as the manifest says (`offSeasonCells[].why`). */
export type AerialOffSeasonWhy = 'noLeafOn' | 'allTurned';

const OFF_SEASON_WHYS: readonly AerialOffSeasonWhy[] = ['noLeafOn', 'allTurned'];

/** Select's note for one reason: `off-season noLeafOn: k1, k2`. */
export function aerialOffSeasonNote(why: AerialOffSeasonWhy, keys: readonly string[]): string {
  return `${AERIAL_OFF_SEASON_NOTE_PREFIX}${why}: ${keys.join(', ')}`;
}

/** The off-season cells from a row's notes, by reason, in the reasons' order. */
export function aerialOffSeasonOf(
  notes: readonly string[] | null | undefined,
): { why: AerialOffSeasonWhy; keys: string[] }[] {
  const out: { why: AerialOffSeasonWhy; keys: string[] }[] = [];
  for (const why of OFF_SEASON_WHYS) {
    const head = `${AERIAL_OFF_SEASON_NOTE_PREFIX}${why}: `;
    const note = (notes ?? []).find((n) => n.startsWith(head));
    if (note === undefined) continue;
    const keys = note
      .slice(head.length)
      .split(',')
      .map((k) => k.trim())
      .filter((k) => k !== '');
    out.push({ why, keys });
  }
  return out;
}

/** The report's path from verify's notes, or `null`. */
export function aerialReportOf(notes: readonly string[] | null | undefined): string | null {
  const note = (notes ?? []).find((n) => n.startsWith(AERIAL_REPORT_NOTE_PREFIX));
  const path = note?.slice(AERIAL_REPORT_NOTE_PREFIX.length).trim();
  return path === undefined || path === '' ? null : path;
}

/**
 * The archive's key from assemble's notes — `archive <key>`, or the take's `already assembled
 * (<when>): archive <key>` — or `null`.
 */
export function aerialArchiveOf(notes: readonly string[] | null | undefined): string | null {
  for (const note of notes ?? []) {
    const m = /(?:^|: )archive (\S+)$/.exec(note);
    if (m) return m[1] as string;
  }
  return null;
}

/**
 * **The tiles stage's `round` before any is spawned**: 0 while the first reconcile reads what landed
 * before (and waits for an earlier run's Machines to go); each spawn round then counts 1, 2, 3 as it
 * starts. The stage writes it (`runTileRounds`' `onRound`), the page reads it (*Checking what landed
 * before*): one number, so the two can't count rounds two ways.
 */
export const AERIAL_FIRST_RECONCILE_ROUND = 0;

/**
 * The longest time left the page will put a number on (24 h). A rate near zero, or a stall caught
 * mid-zoom, would otherwise give days; the assembly's own watch trips at about three hours, so past
 * a day the estimate is noise, and none is given.
 */
export const AERIAL_LEFT_MAX_SECONDS = 24 * 60 * 60;

// ── Verify's checks ────────────────────────────────────────────────────────────────────────────

export interface AerialVerifyCheck {
  /** The check's name in verify (`CheckResult.name`). */
  check: string;
  /** The count its problems are written under: the name with its spaces dropped, then `Problems`. */
  count: string;
  /** The page's name for it. */
  label: string;
  /** Run only when the laptop has the tool (`pmtiles show`); not counted until it reports. */
  optional: boolean;
}

/** The count a check's problems are written under (`cli/verify.ts`' rule). */
export const aerialCheckCountName = (check: string): string =>
  `${check.replace(/\s+/g, '')}Problems`;

const verifyCheck = (check: string, label: string, optional = false): AerialVerifyCheck => ({
  check,
  count: aerialCheckCountName(check),
  label,
  optional,
});

/** Verify's checks, in the order it runs them. */
export const AERIAL_VERIFY_CHECKS: readonly AerialVerifyCheck[] = [
  verifyCheck('archive', 'The archive'),
  verifyCheck('counts', 'Tile counts'),
  verifyCheck('copies', 'Copied work tiles'),
  verifyCheck('spot reads', 'Spot reads'),
  verifyCheck('dates', 'Flight dates'),
  verifyCheck('pmtiles show', 'The pmtiles reader', true),
];

// ── Headline facts ─────────────────────────────────────────────────────────────────────────────

type Counts = readonly { name: string; value: number }[];

/** A count, or `null` when absent, not finite, or negative (a count is never below zero). */
function countOf(counts: Counts, name: string): number | null {
  const found = counts.find((c) => c.name === name)?.value;
  return found === undefined || !Number.isFinite(found) || found < 0 ? null : found;
}

/** `part` never over `whole` when both are known. */
const atMost = (part: number | null, whole: number | null): number | null =>
  part === null || whole === null ? part : Math.min(part, whole);

/** One verify check as it stands: `problems` is `null` until it reports. */
export interface AerialCheckFact {
  check: string;
  label: string;
  problems: number | null;
}

/** A stage's headline: facts, never words. Every count is `null` where it wasn't written. */
export type AerialHeadline =
  | {
      stage: 'select';
      cells: number | null;
      workTiles: number | null;
      workTilesCut: number | null;
      thumbnailsScored: number | null;
      thumbnailsToScore: number | null;
    }
  | {
      stage: 'tiles';
      landed: number | null;
      workTiles: number | null;
      outstanding: number | null;
      /**
       * The round running now: {@link AERIAL_FIRST_RECONCILE_ROUND} (0) during the first reconcile,
       * before anything is spawned, then 1–3 as each spawn round starts.
       */
      round: number | null;
      /** At the close: how many rounds it took. */
      rounds: number | null;
      /** This build's Machines up when Fly's listing last answered. */
      machinesUp: number | null;
      /** When that listing answered (the laptop's ms epoch); `null` until one has. */
      machinesUpAt: number | null;
    }
  | {
      stage: 'assemble';
      bytesWritten: number | null;
      archiveBytes: number | null;
      zoom: number | null;
      workTilesRead: number | null;
      workTiles: number | null;
      /** MB/s, set only once the stage had two beats five or more minutes apart. */
      writeMBps: number | null;
      /**
       * About how long is left, from the rate and the planned archive size (`archiveBytes`, the
       * layout's total); `null` without a positive rate, with nothing left, or past
       * {@link AERIAL_LEFT_MAX_SECONDS}.
       */
      secondsLeft: number | null;
    }
  | {
      stage: 'verify';
      checks: AerialCheckFact[];
      /** Checks that have reported. */
      checksRun: number;
      /** …with no problem. */
      checksPassed: number;
      /** The checks it runs: the required ones, and an optional one once it reports. */
      checksTotal: number;
      countsWorkTilesRead: number | null;
      countsWorkTiles: number | null;
    };

/** A stage's headline facts from its row's counts. */
export function aerialHeadline(stage: AerialBuildStage, counts: Counts): AerialHeadline {
  const c = (name: string) => countOf(counts, name);
  switch (stage) {
    case 'select': {
      const toScore = c(AERIAL_COUNTS.thumbnailsToScore);
      const workTiles = c(AERIAL_COUNTS.workTiles);
      return {
        stage,
        cells: c(AERIAL_COUNTS.cells),
        workTiles,
        workTilesCut: atMost(c(AERIAL_COUNTS.workTilesCut), workTiles),
        thumbnailsScored: atMost(c(AERIAL_COUNTS.thumbnailsScored), toScore),
        thumbnailsToScore: toScore,
      };
    }
    case 'tiles': {
      const workTiles = c(AERIAL_COUNTS.workTiles);
      return {
        stage,
        landed: atMost(c(AERIAL_COUNTS.landed), workTiles),
        workTiles,
        outstanding: atMost(c(AERIAL_COUNTS.outstanding), workTiles),
        round: c(AERIAL_COUNTS.round),
        rounds: c(AERIAL_COUNTS.rounds),
        machinesUp: c(AERIAL_COUNTS.machinesUp),
        machinesUpAt: c(AERIAL_COUNTS.machinesUpAt),
      };
    }
    case 'assemble': {
      const archiveBytes = c(AERIAL_COUNTS.archiveBytes);
      const bytesWritten = atMost(c(AERIAL_COUNTS.bytesWritten), archiveBytes);
      const workTiles = c(AERIAL_COUNTS.workTiles);
      const rate = c(AERIAL_COUNTS.writeMBps);
      const left =
        rate === null || rate <= 0 || archiveBytes === null || bytesWritten === null
          ? null
          : archiveBytes - bytesWritten;
      const seconds =
        left === null || left <= 0 || rate === null ? null : Math.ceil(left / (rate * 1e6));
      return {
        stage,
        bytesWritten,
        archiveBytes,
        zoom: c(AERIAL_COUNTS.zoomWriting),
        workTilesRead: atMost(c(AERIAL_COUNTS.workTilesRead), workTiles),
        workTiles,
        writeMBps: rate,
        secondsLeft:
          seconds === null ||
          !Number.isFinite(seconds) ||
          seconds <= 0 ||
          seconds > AERIAL_LEFT_MAX_SECONDS
            ? null
            : seconds,
      };
    }
    case 'verify': {
      const checks = AERIAL_VERIFY_CHECKS.map((v) => ({
        check: v.check,
        label: v.label,
        problems: c(v.count),
      }));
      const run = checks.filter((k) => k.problems !== null);
      const total = AERIAL_VERIFY_CHECKS.filter(
        (v, i) => !v.optional || (checks[i] as AerialCheckFact).problems !== null,
      ).length;
      const of = c(AERIAL_COUNTS.countsWorkTiles);
      return {
        stage,
        checks,
        checksRun: run.length,
        checksPassed: run.filter((k) => k.problems === 0).length,
        checksTotal: total,
        countsWorkTilesRead: atMost(c(AERIAL_COUNTS.countsWorkTilesRead), of),
        countsWorkTiles: of,
      };
    }
  }
}

/** Whether a verify row's counts hold a check that found problems. */
export function aerialChecksFailed(counts: Counts): boolean {
  return AERIAL_VERIFY_CHECKS.some((v) => (countOf(counts, v.count) ?? 0) > 0);
}

/**
 * **A failed verify that is a verdict, not a crash**: a check counted problems *and* the row closed
 * with its report (`report <path>`, which verify writes only once every check has run). A verify
 * that threw after an earlier check found problems has no report: it is *failed*, its error shown.
 */
export function aerialChecksVerdict(run: Pick<AerialRunFacts, 'counts' | 'notes'>): boolean {
  return aerialChecksFailed(run.counts) && aerialReportOf(run.notes) !== null;
}

// ── The assembler's write rate (one rule for the stage that writes it and the page) ────────────

/** The fewest minutes a rate may span: shorter, and a run of small tiles reads as a pace. */
export const AERIAL_RATE_MIN_SPAN_MS = 5 * MINUTE;
/** The beats a rate is read over: the newest this many. */
export const AERIAL_RATE_BEATS = 3;

/** One of the assembler's beats as the laptop saw it: the Machine's clock and bytes written so far. */
export interface AerialWriteSample {
  at: number;
  bytesWritten: number;
}

/**
 * **The assembler's write rate**, MB/s (10⁶ bytes), or `null`: read over the newest
 * {@link AERIAL_RATE_BEATS} beats since the last restart (bytes written going backwards, or the
 * clock not moving forward), at least two of them, spanning {@link AERIAL_RATE_MIN_SPAN_MS} or more.
 * The assemble stage writes it as `writeMBps` only when this gives one.
 */
export function aerialWriteRate(samples: readonly AerialWriteSample[]): number | null {
  const clean = samples.filter((s) => Number.isFinite(s.at) && Number.isFinite(s.bytesWritten));
  let from = 0;
  for (let i = 1; i < clean.length; i++) {
    const prev = clean[i - 1] as AerialWriteSample;
    const cur = clean[i] as AerialWriteSample;
    if (cur.bytesWritten < prev.bytesWritten || cur.at <= prev.at) from = i;
  }
  const run = clean.slice(from).slice(-AERIAL_RATE_BEATS);
  if (run.length < 2) return null;
  const first = run[0] as AerialWriteSample;
  const last = run[run.length - 1] as AerialWriteSample;
  const span = last.at - first.at;
  if (span < AERIAL_RATE_MIN_SPAN_MS) return null;
  return (last.bytesWritten - first.bytesWritten) / 1e6 / (span / 1000);
}

// ── The build's state ──────────────────────────────────────────────────────────────────────────

/** What {@link aerialBuildState} reads of a stage row. The server's `AerialStageRun` is one. */
export interface AerialRunFacts {
  stage: AerialBuildStage;
  status: 'running' | 'succeeded' | 'failed';
  startedAt: number;
  finishedAt: number | null;
  progressAt: number | null;
  marked: boolean;
  refused: boolean;
  /** A *Wait 30 minutes* still on the row (`stallWait.until`). */
  stallWaitUntil: number | null;
  counts: Counts;
  /**
   * Its notes. Read for verify: a checks verdict closes with its report (`report <path>`), which a
   * verify that threw never wrote, so the two can't be confused. Absent reads as none.
   */
  notes?: readonly string[] | null;
}

/**
 * The build as a whole: nothing reported yet; a stage running (late, stalled or waiting is in
 * `liveness`); between stages; a stage failed or refused; verify's checks failed; built and checked.
 */
export type AerialBuildPhase =
  | 'nothing'
  | 'running'
  | 'between'
  | 'failed'
  | 'refused'
  | 'checksFailed'
  | 'built';

/** A stage's state in the page's *Stages* table, and each earlier attempt's under it. */
export type AerialStageState =
  | 'done'
  | 'running'
  | 'late'
  | 'stalled'
  | 'failed'
  | 'refused'
  /**
   * Verify's only: it ran every check and closed with its report, and some check counted problems
   * ({@link aerialChecksVerdict}). A verify that crashed is *failed*; a marked one is *failed*.
   */
  | 'checksFailed'
  | 'notStarted'
  /** Its newest row started before an earlier stage's newest: it ran from an older build. */
  | 'earlier'
  /**
   * An earlier attempt only, never a stage's newest row: left open, and a later run of its stage
   * started after it was last heard from and succeeded ({@link aerialAbandoned}).
   */
  | 'abandoned';

export interface AerialStageEntry<R extends AerialRunFacts = AerialRunFacts> {
  stage: AerialBuildStage;
  /** Its newest row, by start; `null` when it has none. */
  run: R | null;
  /** Its earlier rows, newest first (re-runs). */
  attempts: R[];
  /**
   * Each earlier row's own state, in `attempts`' order: an open one by the stall rule, a closed one
   * by how it closed, and *abandoned* for one {@link aerialAbandoned} lets go.
   */
  attemptStates: AerialStageState[];
  /** Every row it has: `attempts.length + 1`, or 0. */
  runs: number;
  /** Its newest row started before the newest row of an earlier stage. */
  earlier: boolean;
  state: AerialStageState;
}

export interface AerialBuildState<R extends AerialRunFacts = AerialRunFacts> {
  phase: AerialBuildPhase;
  /**
   * The stage the phase is about: the open one (running), the one that failed or refused, verify
   * (checks failed, built), the last that finished (between); `null` for nothing.
   */
  stage: AerialBuildStage | null;
  /** Between stages: the first stage with nothing counted yet. */
  next: AerialBuildStage | null;
  /** The open row (running only): the worst by the stall rule, the newest of equals. */
  current: R | null;
  /** The row the page's head reads: the open one, else the phase's stage's newest. */
  shown: R | null;
  /** The open row's, else finished. */
  liveness: RunLiveness;
  /** The four, in order. */
  stages: AerialStageEntry<R>[];
  /** The rows left open that no longer hold the build ({@link aerialAbandoned}), as given. */
  abandoned: R[];
}

/** A stage row by core's stall rule, at `now`. */
export function aerialRunLiveness(run: AerialRunFacts, now: number): RunLiveness {
  return runLiveness(
    {
      kind: aerialKindOf(run.stage),
      status: run.status,
      ...(run.progressAt === null ? {} : { progressAt: run.progressAt }),
      ...(run.marked ? { markedFailed: true } : {}),
      ...(run.stallWaitUntil === null ? {} : { stallWaitUntil: run.stallWaitUntil }),
    },
    now,
  );
}

const RANK: Record<RunLiveness['state'], number> = {
  finished: -1,
  running: 0,
  notRecorded: 1,
  late: 2,
  waiting: 3,
  stalled: 4,
};

const failedRun = (r: AerialRunFacts) => r.status === 'failed' || r.marked;

/** A row still writing as far as its record says: open, and not marked failed. */
const openRun = (r: AerialRunFacts) => r.status === 'running' && !r.marked;

/**
 * **When a stage row was last heard from**: its newest beat or flush (`progressAt`, which the server
 * stamps at the row's start and at every write after), else its start.
 */
export const aerialLastHeardAt = (run: Pick<AerialRunFacts, 'startedAt' | 'progressAt'>): number =>
  Math.max(run.startedAt, run.progressAt ?? Number.NEGATIVE_INFINITY);

/**
 * **An attempt left open that no longer holds its build** (the founder's ruling of 2026-11-30, D370):
 * `run` is open and unmarked, and another row of **the same stage** in `runs` (one build's rows, so
 * one campaign) **started after `run` was last heard from and succeeded unmarked**. A laptop killed
 * mid-stage leaves its row open for good (a SIGKILL or a power cut skips the logger's own close); once
 * the stage has run again and finished, the old row is history, not a stage at work.
 *
 * - **A later success, not a later run.** A later run still open, late, stalled or failed proves
 *   nothing finished: both rows stay open and the worst by the stall rule leads, so a stage running
 *   twice is still flagged.
 * - **The same stage only.** A later stage's success doesn't let an open row go: an open tiles row
 *   with no later tiles success is the only tiles run on record, nothing says it finished, and the
 *   assemble that followed may have read a part of what it cut.
 * - **Still heard from, still held.** If the row beat or flushed after the later run started — two
 *   processes alive at once, which the campaign lock is meant to prevent — it isn't abandoned, and
 *   the moment an abandoned row beats again it holds the build again: a row still beating is never
 *   let go by this rule. Equal instants hold.
 *
 * Its own stage's newest row is never abandoned (nothing of the stage started after it). Nothing here
 * reads the clock: a row is abandoned by the record alone.
 */
export function aerialAbandoned(run: AerialRunFacts, runs: readonly AerialRunFacts[]): boolean {
  if (!openRun(run)) return false;
  const heard = aerialLastHeardAt(run);
  return runs.some(
    (later) =>
      later !== run &&
      later.stage === run.stage &&
      later.startedAt > heard &&
      later.status === 'succeeded' &&
      !later.marked,
  );
}

/**
 * **How a failed stage row ended**, one rule for the *Stages* table's row and the build's phase: a mark
 * reads *failed* whatever the row said; else a refusal (its close carried the refused note) reads
 * *refused*; else a verify that ran every check and closed with its report, some check counting
 * problems ({@link aerialChecksVerdict}), reads *checks failed*; anything else — a verify that crashed
 * included — reads *failed*. For a row that failed (status failed, or marked).
 */
export function aerialFailedStateOf(
  run: Pick<AerialRunFacts, 'stage' | 'marked' | 'refused' | 'counts' | 'notes'>,
): 'failed' | 'refused' | 'checksFailed' {
  if (run.marked) return 'failed';
  if (run.refused) return 'refused';
  if (run.stage === 'verify' && aerialChecksVerdict(run)) return 'checksFailed';
  return 'failed';
}

/**
 * **What the sidebar's tail and Health say for a build that ended failed, beyond *failed***: its phase
 * where the page's badge says more — *refused*, *checks failed* — else `null` (*failed*, or not
 * failed). The lane (`machineryRuns.aerialLaneTailOf`) and Health (`runHealth`'s `failedAs`) take it
 * from here, so neither says *failed* beside a page that says *Checks failed* (D370).
 */
export function aerialFailedAs(phase: AerialBuildPhase): 'refused' | 'checksFailed' | null {
  switch (phase) {
    case 'refused':
    case 'checksFailed':
      return phase;
    case 'nothing':
    case 'running':
    case 'between':
    case 'failed':
    case 'built':
      return null;
  }
}

/**
 * **The build's state from its stage rows** at `now` — exactly one phase:
 *
 * - **running** while any row is open, unmarked and not abandoned ({@link aerialAbandoned}: an
 *   attempt left open that a later run of its stage outlived and finished no longer counts, though
 *   its row is still listed, *abandoned*); an older attempt left open with no such later success
 *   still holds the build (it needs a look, and *Mark failed* acts on it); the current row is the
 *   worst by the stall rule;
 * - otherwise, the first stage in order whose counted newest row failed decides **failed**,
 *   **refused** (its close carried the refused note), or for verify **checks failed** (a check
 *   counted problems and the row closed with its report: {@link aerialChecksVerdict}; a verify that
 *   threw is failed);
 * - **built** when every stage's newest row exists, counts and succeeded unmarked;
 * - **between** otherwise: the last counted stage finished, `next` is the first without a counted
 *   row; **nothing** when there is no row at all.
 */
export function aerialBuildState<R extends AerialRunFacts>(
  runs: readonly R[],
  now: number,
): AerialBuildState<R> {
  // Newest first within each stage.
  const byStage = new Map<AerialBuildStage, R[]>(STAGE_ORDER.map((s) => [s, []]));
  for (const r of runs) byStage.get(r.stage)?.push(r);
  for (const list of byStage.values()) list.sort((a, b) => b.startedAt - a.startedAt);

  const newest = (s: AerialBuildStage) => (byStage.get(s) as R[])[0] ?? null;
  const counted = new Map<AerialBuildStage, boolean>();
  for (const [i, s] of STAGE_ORDER.entries()) {
    const run = newest(s);
    counted.set(
      s,
      run !== null &&
        STAGE_ORDER.slice(0, i).every((e) => {
          const before = newest(e);
          return before === null || run.startedAt > before.startedAt;
        }),
    );
  }

  // The rows a later success of their stage let go: they hold nothing below.
  const abandoned = runs.filter((r) => aerialAbandoned(r, byStage.get(r.stage) ?? []));
  const isAbandoned = (r: R) => abandoned.includes(r);

  /** One row's state: open by the stall rule, else how it closed (`counts`: false reads *earlier*). */
  const rowState = (run: R, counts: boolean): AerialStageState => {
    if (isAbandoned(run)) return 'abandoned';
    const l = aerialRunLiveness(run, now);
    if (l.state === 'running') return 'running';
    if (l.state === 'late' || l.state === 'notRecorded') return 'late';
    if (l.state === 'stalled' || l.state === 'waiting') return 'stalled';
    if (!counts) return 'earlier';
    return failedRun(run) ? aerialFailedStateOf(run) : 'done';
  };
  const stages: AerialStageEntry<R>[] = STAGE_ORDER.map((s) => {
    const list = byStage.get(s) as R[];
    const run = list[0] ?? null;
    const attempts = list.slice(1);
    return {
      stage: s,
      run,
      attempts,
      attemptStates: attempts.map((a) => rowState(a, true)),
      runs: list.length,
      earlier: list.length > 0 && !counted.get(s),
      state: run === null ? 'notStarted' : rowState(run, counted.get(s) === true),
    };
  });

  const finished: RunLiveness = { state: 'finished' };
  const base = { stages, next: null, current: null, liveness: finished, abandoned };

  // Running: any open, unmarked row that isn't abandoned.
  let current: R | null = null;
  let currentLiveness: RunLiveness = finished;
  for (const r of runs) {
    if (isAbandoned(r)) continue;
    const l = aerialRunLiveness(r, now);
    if (l.state === 'finished') continue;
    const better =
      current === null ||
      RANK[l.state] > RANK[currentLiveness.state] ||
      (RANK[l.state] === RANK[currentLiveness.state] && r.startedAt > current.startedAt);
    if (better) {
      current = r;
      currentLiveness = l;
    }
  }
  if (current !== null) {
    return {
      ...base,
      phase: 'running',
      stage: current.stage,
      current,
      shown: current,
      liveness: currentLiveness,
    };
  }

  if (runs.length === 0) return { ...base, phase: 'nothing', stage: null, shown: null };

  // A counted stage whose newest row failed decides, the first in order.
  for (const s of STAGE_ORDER) {
    const run = newest(s);
    if (run === null || !counted.get(s) || !failedRun(run)) continue;
    return { ...base, phase: aerialFailedStateOf(run), stage: s, shown: run };
  }

  if (STAGE_ORDER.every((s) => counted.get(s))) {
    return { ...base, phase: 'built', stage: 'verify', shown: newest('verify') };
  }
  const last = [...STAGE_ORDER].reverse().find((s) => counted.get(s)) as AerialBuildStage;
  return {
    ...base,
    phase: 'between',
    stage: last,
    // Not built, and nothing failed: some stage has no counted row.
    next: STAGE_ORDER.find((s) => !counted.get(s)) as AerialBuildStage,
    shown: newest(last),
  };
}

/**
 * When a running stage of `stage` falls late and stalled, by its gap (for the page's *Your laptop
 * reports about every …* line): the gap, and the quiet at which each verdict begins.
 */
export function aerialStagePace(stage: AerialBuildStage): {
  expectedMs: number;
  lateAfterMs: number;
  stalledAfterMs: number;
} {
  const expectedMs = RUN_QUIET_MS[aerialKindOf(stage)] as number;
  return {
    expectedMs,
    lateAfterMs: RUN_LATE_FACTOR * expectedMs,
    stalledAfterMs: RUN_STALLED_FACTOR * expectedMs,
  };
}

// ── The commands ───────────────────────────────────────────────────────────────────────────────

/**
 * The Fly app an aerial Machine runs on when `FLY_APP` is unset (`spawn.sh`'s default): production's.
 * Dev's builds move to dev's own app at the cutover's handover (D474), so the console names the app
 * its own deployment states ({@link aerialCommands}' `flyApp`), not this.
 */
export const AERIAL_FLY_APP = 'skating-imagery';

/** A Fly app's name, strictly (as the backend's `isFlyAppName`): it is spliced into a shell line. */
export function isAerialFlyApp(name: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name);
}

/** The laptop's log of a campaign's runs (`run-aerial.sh`, under the default scratch directory). */
export const aerialLogPath = (campaign: string): string =>
  `scripts/aerial/.scratch/run-${campaign}.log`;

/**
 * **What to type on the laptop** for a build, each line with its comment, as typed from the repo's
 * root: carry on (every finished stage is kept); the stage that stopped, alone (when `stage` is
 * given); the log; what's up on Fly; and stop this build's Machines. A pilot campaign needs its
 * pilot's name for the run lines (`--pilot`); without it they are left out rather than printed
 * unrunnable. Nothing for an id that isn't a campaign's.
 *
 * **A narrowed build** (`narrowed`: started with `--states`, `--cells` or `--from-current`, which no
 * row records whole; a pilot always is, since its select needs `--cells`) gets no line that runs
 * select — carry on runs it first — because without the flags it was started with select would pick
 * the whole region again and tiles would then cut all of it on Fly: hours of Machines nobody asked
 * for (or, for a pilot, a refusal). The stages after select read the manifest it wrote, so the stage
 * alone is still given for them.
 *
 * Every line but the stop line passes core's `pasteWords`; that one is a pipeline on purpose (`|`,
 * a quoted `jq` program), built only from the validated stamp. `xargs -r`: nothing up, nothing run.
 *
 * **A build that recorded on production** (`prod`) gets `--prod` on every line that runs a stage, so
 * a pasted one records where the build did, proven first (D474). Which console may offer them is the
 * caller's rule (the web's `machineOf`: only production's).
 *
 * **The Fly lines name `flyApp`**: the app the console's own deployment states (its `FLY_APP`, unset
 * read as production's {@link AERIAL_FLY_APP}). After the handover dev's builds cut on dev's own app,
 * and a stop line naming production's would stop production's Machines from dev's console. `null`
 * (the console can't know its app), or a name that isn't strictly an app's, leaves both Fly lines out.
 */
export function aerialCommands(
  campaign: string,
  stage: AerialBuildStage | null,
  pilot: string | null = null,
  narrowed = false,
  prod = false,
  flyApp: string | null = AERIAL_FLY_APP,
): CopyCommand[] {
  if (!isAerialCampaignId(campaign)) return [];
  const isPilot = isAerialPilotCampaign(campaign);
  const narrow = narrowed || isPilot;
  const runnable = !isPilot || (pilot !== null && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(pilot));
  const lines: CopyCommand[] = [];
  if (runnable) {
    const options = {
      ...(isPilot ? { pilot: pilot as string } : {}),
      ...(prod ? { prod: true } : {}),
    };
    if (!narrow) {
      lines.push({
        comment: 'Carry on: every finished stage is kept, and the next one starts',
        command: `caffeinate -i ${aerialRebuildCommand(campaign, options)}`,
      });
    }
    if (stage !== null && !(narrow && stage === 'select')) {
      lines.push({
        comment: narrow
          ? `The ${stage} stage alone: it reads the manifest select wrote, so it needs none of select’s flags`
          : `The ${stage} stage alone, again`,
        command: `caffeinate -i ${aerialRebuildCommand(campaign, { ...options, stage })}`,
      });
    }
  }
  lines.push({ comment: 'Follow the log', command: `tail -f ${aerialLogPath(campaign)}` });
  if (flyApp !== null && isAerialFlyApp(flyApp)) {
    lines.push(
      { comment: 'What’s up on Fly', command: `fly machine list --app ${flyApp}` },
      {
        comment: 'Stop this build’s Machines (stop the run in its terminal first)',
        command:
          `fly machine list --app ${flyApp} --json | jq -r '.[] | select((.name // "") | ` +
          `test("${aerialMachinePattern(campaign).source}")) | .id' | ` +
          `xargs -r -n1 fly machine stop --app ${flyApp}`,
      },
    );
  }
  return lines;
}
