import {
  AERIAL_BUILD_STAGES,
  AERIAL_COUNTS,
  AERIAL_TILES_BEAT_MS,
  AERIAL_VERIFY_CHECKS,
  type AerialBuildPhase,
  type AerialBuildStage,
  type AerialBuildState,
  type AerialHeadline,
  type AerialOffSeasonWhy,
  type AerialStageState,
  aerialArchiveOf,
  aerialBuildState,
  aerialCommands,
  aerialFlownOf,
  aerialHeadline,
  aerialLogPath,
  aerialOffSeasonOf,
  aerialReportOf,
  type ConsoleTier,
  type CopyCommand,
} from '@skating/core';

import { shortAge } from '@/lib/ages';

import { historyWhen } from '../../shell/consoleTime';
import type { StageTone } from '../corpus/StageBar';
import { CORE_RULE, type LivenessRule } from '../liveness';
import type {
  AerialBuildPageView,
  AerialBuildRowView,
  AerialStageRunView,
  LivenessView,
} from '../machineryTypes';
import { clock, count, elapsedParts, quietWords } from '../runs/runFormat';
import { type HeadBadge, headBadge } from '../runs/runModel';
import type { RunChip, RunRowModel } from '../runs/runRows';
import * as W from './aerialWords';

/**
 * **What the Summer aerial page reads off a build** — pure, the clock passed in, so a story pins
 * every age and every late or stalled mark. Every verdict is core's: the build's state is
 * `aerialBuildState` over the stage rows the read carried, **re-run on the page's ticking clock** (the
 * server ran the same function at its read clock, so at one instant the two can't disagree, and a
 * stage turns late on the second it does rather than at the next answer). The facts are core's
 * (`aerialHeadline`, the note readers, `aerialCommands`); this module only decides which of them a
 * state draws and hands their words to `aerialWords`.
 *
 * **A count a stage didn't write reads *not reported yet***, never 0: today's rows carry none of the
 * counts B05-3's record adds (`round`, `machinesUp`, `writeMBps`, the thumbnails, verify's counts
 * read), so every headline degrades to what was written.
 */

type Run = AerialStageRunView;
type Counts = Run['counts'];

/** Every stage row the read carried: each stage's newest and its earlier attempts. */
export function runsOf(view: Pick<AerialBuildPageView, 'stages'>): Run[] {
  return view.stages.flatMap((s) => [...(s.run === null ? [] : [s.run]), ...s.attempts]);
}

/** The build's state at `now`: core's `aerialBuildState` over the read's rows, by core's stall rule. */
export function buildStateAt(
  view: Pick<AerialBuildPageView, 'stages'>,
  now: number,
): AerialBuildState<Run> {
  return aerialBuildState(runsOf(view), now);
}

/** A row's liveness at `now`, re-read from the inputs it carries (else the server's). */
export function runLivenessAt(run: Run, now: number, rule: LivenessRule = CORE_RULE): LivenessView {
  const inputs = run.livenessInputs;
  return inputs === null ? run.liveness : rule(inputs.self, now);
}

const countOf = (counts: Counts, name: string): number | null => {
  const v = counts.find((c) => c.name === name)?.value;
  return v === undefined || !Number.isFinite(v) || v < 0 ? null : v;
};

/** A run still writing: open and not marked. */
export const isOpen = (run: Pick<Run, 'status' | 'marked'>): boolean =>
  run.status === 'running' && !run.marked;

// ── The head ───────────────────────────────────────────────────────────────────────────────────

/** "Summer aerial build · whole region · dev", "… · pilot north · dev", "… · partial · VT, NH". */
export function kickerOf(
  view: Pick<AerialBuildPageView, 'pilot' | 'pilotName' | 'scope' | 'deployment' | 'isProd'>,
  dryRun = false,
): string {
  const scope = view.pilot
    ? W.KICKER_PILOT(view.pilotName)
    : view.scope !== null && !view.scope.complete
      ? W.KICKER_PARTIAL(view.scope.states)
      : W.SCOPE_WORDS.whole;
  return [
    W.KICKER_BUILD,
    scope,
    view.isProd ? W.PRODUCTION : view.deployment,
    ...(dryRun ? [W.DRY_RUN] : []),
  ].join(' · ');
}

/**
 * The head's badge: a running build's liveness as every run page says it (*Running*, *Late · 34 min
 * quiet*, *Stalled · 2 h quiet*, *Waiting until 18:42*); otherwise its state, a mark naming its time.
 */
export function badgeOf(
  phase: AerialBuildPhase,
  liveness: LivenessView,
  markedAt: number | null,
  timeZone?: string,
): HeadBadge {
  switch (phase) {
    case 'running':
      return headBadge(liveness, 'running', null, timeZone);
    case 'failed':
      return markedAt === null
        ? { words: W.BADGE.failed, tone: 'bad' }
        : headBadge(liveness, 'failed', markedAt, timeZone);
    case 'refused':
      return { words: W.BADGE.refused, tone: 'bad' };
    case 'checksFailed':
      return { words: W.BADGE.checksFailed, tone: 'bad' };
    case 'built':
      return { words: W.BADGE.built, tone: 'quiet' };
    case 'between':
      return { words: W.BADGE.between, tone: 'quiet' };
    case 'nothing':
      return { words: W.BADGE.nothing, tone: 'quiet' };
  }
}

// ── The *Stages* stat ──────────────────────────────────────────────────────────────────────────

/**
 * Each stage as the *Stages* stat draws it: its newest row's state — unless an earlier run of it is
 * the one holding the build (two processes at once), whose state leads, so the stat never says
 * *4 done* beside a *Stalled* badge.
 */
function statStagesOf(
  state: AerialBuildState<Run>,
): { stage: AerialBuildStage; state: AerialStageState; run: Run | null }[] {
  return state.stages.map((s) => {
    const i = state.current === null ? -1 : s.attempts.indexOf(state.current);
    return i < 0
      ? { stage: s.stage, state: s.state, run: s.run }
      : { stage: s.stage, state: s.attemptStates[i] ?? s.state, run: state.current };
  });
}

/** The stage bar: one segment a stage, toned by its state (a held stall amber). */
export function stageSegmentsOf(
  state: AerialBuildState<Run>,
  liveness: LivenessView,
): { id: AerialBuildStage; tone: StageTone }[] {
  return statStagesOf(state).map((s) => {
    const tone = ((): StageTone => {
      switch (s.state) {
        case 'done':
          return 'done';
        case 'running':
          return 'running';
        case 'late':
          return 'late';
        case 'stalled':
          // A stall held by *Wait 30 minutes* is amber, as the run pages draw it.
          return state.current === s.run && liveness.state === 'waiting' ? 'waiting' : 'stalled';
        case 'failed':
        case 'refused':
        case 'checksFailed':
          return 'failed';
        case 'earlier':
        // A stage's newest row is never abandoned (only an earlier attempt is): drawn as earlier.
        case 'abandoned':
          return 'dead';
        case 'notStarted':
          return 'idle';
      }
    })();
    return { id: s.stage, tone };
  });
}

/** The stat's line: "1 done · tiles running · 2 to go". */
export function stagesLine(state: AerialBuildState<Run>, liveness: LivenessView): string {
  const stages = statStagesOf(state);
  const done = stages.filter((s) => s.state === 'done').length;
  const parts = [W.doneWords(done)];
  const at = stages.find((s) =>
    ['running', 'late', 'stalled', 'failed', 'refused', 'checksFailed'].includes(s.state),
  );
  if (at !== undefined) {
    const word =
      at.state === 'stalled' && state.current === at.run && liveness.state === 'waiting'
        ? W.STAGE_STATE_LOWER.waiting
        : W.STAGE_STATE_LOWER[at.state as keyof typeof W.STAGE_STATE_LOWER];
    parts.push(`${W.stageWord(at.stage)} ${word}`);
  }
  const toGo = stages.filter((s) => s.state === 'notStarted' || s.state === 'earlier').length;
  if (toGo > 0) parts.push(W.toGoWords(toGo));
  return parts.join(' · ');
}

// ── A stage's headline stat ────────────────────────────────────────────────────────────────────

/** One stat's facts, as `StatTile` takes them. */
export type StatModel = {
  key: string;
  label: string;
  value: string;
  unit?: string;
  sub?: string;
  tone: 'default' | 'warn' | 'bad' | 'dim';
};

const absent = (key: string, label: string, sub?: string): StatModel => ({
  key,
  label,
  value: W.NOT_REPORTED,
  tone: 'dim',
  ...(sub !== undefined && { sub }),
});

/**
 * A part of a whole, as a stat draws it: the part as the value, *of the whole* and the unit in the
 * gray slot ("1,204" *of 1,764 landed*), so a stat never runs into its neighbor; the unit alone when
 * the whole wasn't written.
 */
const ofWhole = (part: string, whole: string | null, unit?: string) => {
  const u = whole === null ? unit : W.ofWhole(whole, unit);
  return { value: part, ...(u !== undefined && { unit: u }) };
};

/** About how long is left, from seconds: "55 m", "1 h 5 m". */
const leftOf = (seconds: number) =>
  elapsedParts(seconds * 1000)
    .map((p) => `${p.value} ${p.unit}`)
    .join(' ');

/**
 * **A stage's headline**, from core's facts (`aerialHeadline`): what the stage is doing, in numbers,
 * and *not reported yet* wherever its row didn't write one — today's rows write no `round`,
 * `writeMBps`, thumbnails or verify counts-read, and the page never reads their absence as zero.
 */
export function headlineStat(stage: AerialBuildStage, run: Run): StatModel {
  const h = aerialHeadline(stage, run.counts);
  const open = isOpen(run);
  return statOf(h, open);
}

function statOf(h: AerialHeadline, open: boolean): StatModel {
  switch (h.stage) {
    case 'select': {
      if (open) {
        if (h.thumbnailsScored === null) {
          return absent('headline', W.THUMBNAILS, W.SCORING);
        }
        return {
          key: 'headline',
          label: W.THUMBNAILS,
          ...ofWhole(
            count(h.thumbnailsScored),
            h.thumbnailsToScore === null ? null : count(h.thumbnailsToScore),
          ),
          sub: W.SCORING,
          tone: 'default',
        };
      }
      const sub =
        h.workTiles === null ? W.notReported('Work tiles') : W.workTilesToCut(h.workTiles);
      return h.cells === null
        ? absent('headline', W.CELLS, sub)
        : {
            key: 'headline',
            label: W.CELLS,
            value: count(h.cells),
            unit: W.CELLS_UNIT,
            sub,
            tone: 'default',
          };
    }
    case 'tiles': {
      const sub = open
        ? h.round === null
          ? W.notReported('Round')
          : W.roundWords(h.round)
        : h.rounds === null
          ? W.notReported('Rounds')
          : [
              W.roundsWords(h.rounds),
              ...(h.outstanding !== null && h.outstanding > 0
                ? [W.outstandingWords(h.outstanding)]
                : []),
            ].join(' · ');
      return h.landed === null
        ? absent('headline', W.WORK_TILES, sub)
        : {
            key: 'headline',
            label: W.WORK_TILES,
            ...ofWhole(count(h.landed), h.workTiles === null ? null : count(h.workTiles)),
            sub,
            tone: 'default',
          };
    }
    case 'assemble': {
      const parts: string[] = [];
      if (h.zoom !== null) parts.push(W.zoomWords(h.zoom));
      if (h.writeMBps !== null) {
        // Time left only while the stage writes: a closed row's last rate is history, not a pace.
        parts.push(
          h.secondsLeft === null || !open
            ? W.rateWords(h.writeMBps)
            : `${W.rateWords(h.writeMBps)}, ${W.leftWords(leftOf(h.secondsLeft))}`,
        );
      } else if (open && h.bytesWritten !== null) {
        parts.push(W.NO_RATE_YET);
      }
      const sub = parts.length > 0 ? parts.join(' · ') : W.notReported('Zoom');
      if (h.bytesWritten === null) return absent('headline', W.WRITTEN, sub);
      return {
        key: 'headline',
        label: W.WRITTEN,
        ...ofWhole(
          W.gbFigure(h.bytesWritten),
          h.archiveBytes === null ? null : W.gbFigure(h.archiveBytes),
          W.GB,
        ),
        sub,
        tone: 'default',
      };
    }
    case 'verify': {
      const problems = h.checks.filter((c) => c.problems !== null && c.problems > 0).length;
      const sub =
        problems > 0
          ? W.checksProblems(problems)
          : h.countsWorkTilesRead !== null
            ? W.countsRead(
                count(h.countsWorkTilesRead),
                h.countsWorkTiles === null
                  ? W.NOT_REPORTED.toLowerCase()
                  : count(h.countsWorkTiles),
              )
            : open
              ? W.CHECKING
              : undefined;
      return {
        key: 'headline',
        label: W.CHECKS,
        ...ofWhole(count(h.checksPassed), count(h.checksTotal)),
        tone: problems > 0 ? 'bad' : 'default',
        ...(sub !== undefined && { sub }),
      };
    }
  }
}

/** The archive's size (a built build's second stat), from assemble's counts. */
export function sizeStat(assemble: Run | null): StatModel {
  const bytes = assemble === null ? null : countOf(assemble.counts, AERIAL_COUNTS.archiveBytes);
  return bytes === null
    ? absent('size', W.SIZE)
    : { key: 'size', label: W.SIZE, value: W.gbFigure(bytes), unit: W.GB, tone: 'default' };
}

/** When the build started (its oldest row read) and when it ended (its newest close), if it has. */
export function spanOf(
  view: Pick<AerialBuildPageView, 'stages'>,
  phase: AerialBuildPhase,
): { startedAt: number | null; endedAt: number | null } {
  const runs = runsOf(view);
  if (runs.length === 0) return { startedAt: null, endedAt: null };
  const startedAt = Math.min(...runs.map((r) => r.startedAt));
  const ends = runs.flatMap((r) => (r.finishedAt === null ? [] : [r.finishedAt]));
  const ended = phase !== 'running' && phase !== 'between' && ends.length > 0;
  return { startedAt, endedAt: ended ? Math.max(...ends) : null };
}

// ── The notes ──────────────────────────────────────────────────────────────────────────────────

/** A count of Machines older than this (two of the tiles stage's beats) is said to be old. */
export const FLY_COUNT_STALE_MS = 2 * AERIAL_TILES_BEAT_MS;

/**
 * **The Fly line**: while tiles is the open stage, how many of this build's Machines were up and
 * when — timed by `machinesUpAt`, the laptop's clock when Fly's listing answered, never by the
 * heartbeat (a listing that fails leaves the count while the heartbeat moves on); said as the last
 * count, with its time, once it is older than two beats; *not counted yet* until a listing has
 * answered — and that the winter imagery's cuts don't wait for the build. While assemble is open,
 * that it runs on one Machine. Nothing for select or verify, nor for a stage that has closed.
 */
export function flyLineOf(
  state: AerialBuildState<Run>,
  now: number,
  timeZone?: string,
): string | null {
  const run = state.current;
  if (state.phase !== 'running' || run === null || !isOpen(run)) return null;
  if (run.stage === 'assemble') return W.FLY_ASSEMBLER;
  if (run.stage !== 'tiles') return null;
  const machines = countOf(run.counts, AERIAL_COUNTS.machinesUp);
  const at = countOf(run.counts, AERIAL_COUNTS.machinesUpAt);
  if (machines === null || at === null) return W.FLY_NOT_COUNTED;
  return now - at > FLY_COUNT_STALE_MS
    ? W.flyLineStale(machines, clock(at, timeZone))
    : W.flyLine(machines, clock(at, timeZone));
}

/** Between stages: when the last one finished, and that the next hasn't started. */
export function betweenLineOf(
  state: AerialBuildState<Run>,
  now: number,
  timeZone?: string,
): string | null {
  if (state.phase !== 'between' || state.stage === null || state.next === null) return null;
  const run = state.stages.find((s) => s.stage === state.stage)?.run ?? null;
  const at = run?.finishedAt ?? run?.startedAt ?? null;
  if (at === null) return null;
  // The next stage may have rows that ran before the last select: it did start, from an older one.
  const ranBefore = (state.stages.find((s) => s.stage === state.next)?.runs ?? 0) > 0;
  return (ranBefore ? W.betweenAgainLine : W.betweenLine)(
    state.stage,
    clock(at, timeZone),
    quietWords(now - at),
    state.next,
  );
}

/** A failed or refused stage, said where it happened (a mark is drawn by its own note). */
export type FailureModel = {
  stage: AerialBuildStage;
  lead: string;
  error: string;
  /** A tiles failure's work tiles, and the way on. */
  tiles: string | null;
};

export function failureOf(state: AerialBuildState<Run>): FailureModel | null {
  if (state.phase !== 'failed' && state.phase !== 'refused') return null;
  const run = state.shown;
  if (run === null || run.marked || state.stage === null) return null;
  const tiles =
    state.stage === 'tiles' && run.failures.total > 0
      ? W.neverLanded(run.failures.total, run.failures.keys)
      : null;
  return {
    stage: state.stage,
    lead: state.phase === 'refused' ? W.refusedLead(state.stage) : W.failedLead(state.stage),
    error: run.error === null || run.error.trim() === '' ? W.NO_ERROR : W.asSentence(run.error),
    tiles,
  };
}

// ── The *Stages* table ─────────────────────────────────────────────────────────────────────────

export type StageRowTone = 'fg' | 'warn' | 'bad' | 'dim' | 'quiet';

/**
 * One row of *Stages*: the stage, what it does, its state, when it started, how long it took — or,
 * under it, one of its earlier runs (`attempt`), its own state and, for one abandoned, why.
 */
export type StageRowModel = {
  /** The stage's name, or an earlier run's id: unique in the table. */
  key: string;
  stage: AerialBuildStage;
  /** An earlier run of the stage, drawn under it. */
  attempt: boolean;
  name: string;
  does: string;
  state: string;
  tone: StageRowTone;
  /** The row the tail and *Outcome* switch to; `null` for a stage with no row. */
  runId: Run['id'] | null;
  startedAt: number | null;
  /** How long it took; `null` while open or never started. */
  tookMs: number | null;
  /** *2 runs* where it ran more than once; `null` otherwise. */
  runs: string | null;
};

/**
 * **A stage's state in words** — the one rule the page says a state by: the *Stages* table's row,
 * the head's badge for a build that failed or refused (`W.BADGE`'s words are these), and the
 * *Ended* stat ({@link endedWordsOf}). A mark says so in the table; the badge names its time and
 * the stat adds *By hand*.
 */
export function stageStateWords(state: AerialStageState, marked = false): string {
  switch (state) {
    case 'failed':
      return marked ? W.STAGE_STATE.marked : W.STAGE_STATE.failed;
    default:
      return W.STAGE_STATE[state];
  }
}

/**
 * How the shown row ended, in {@link stageStateWords}' words (*Done*, *Failed*, *Refused*,
 * *Checks failed*), for the *Ended* stat — so a refused stage never reads *Refused* in the badge and
 * *failed* beside it, nor a verify whose checks failed *Checks failed* there and *failed* here.
 * `null` while a row is open (the heartbeat speaks then) or with no row to show.
 */
export function endedWordsOf(state: AerialBuildState<Run>): string | null {
  if (state.current !== null || state.shown === null) return null;
  const entry = state.stages.find((s) => s.run === state.shown);
  if (entry === undefined) return null;
  switch (entry.state) {
    case 'done':
    case 'failed':
    case 'refused':
    case 'checksFailed':
      // A mark's *By hand* is the stat's own unit, so the word is the plain one.
      return stageStateWords(entry.state);
    default:
      return null;
  }
}

/** A row's tone by its state: red won't recover without a person, amber is late or held. */
function rowTone(
  s: AerialStageState,
  run: Run | null,
  state: AerialBuildState<Run>,
  liveness: LivenessView,
): StageRowTone {
  switch (s) {
    case 'done':
      return 'quiet';
    case 'running':
      return 'fg';
    case 'late':
      return 'warn';
    case 'stalled':
      return state.current === run && liveness.state === 'waiting' ? 'warn' : 'bad';
    case 'failed':
    case 'refused':
    case 'checksFailed':
      return 'bad';
    case 'earlier':
    case 'notStarted':
    case 'abandoned':
      return 'dim';
  }
}

/**
 * ***Stages***: one row a stage, in order, and under it each of its earlier runs, newest first. An
 * earlier run still open that holds the build reads by the stall rule, toned as a stage would be (it
 * is the build's current row); one that closed, or was abandoned, is history and dimmed — its own
 * word kept (*Done*, *Failed*, *Abandoned*), and an abandoned one says why
 * (*Left open when a later run finished*). Nothing about an abandoned run asks for a press.
 */
export function stageRowsOf(state: AerialBuildState<Run>, liveness: LivenessView): StageRowModel[] {
  return state.stages.flatMap((s) => {
    const info = AERIAL_BUILD_STAGES.find((i) => i.stage === s.stage);
    const run = s.run;
    const head: StageRowModel = {
      key: s.stage,
      stage: s.stage,
      attempt: false,
      name: W.STAGE_NAME[s.stage],
      does: info?.does ?? '',
      state: stageStateWords(s.state, run?.marked === true),
      tone: rowTone(s.state, run, state, liveness),
      runId: run?.id ?? null,
      startedAt: run?.startedAt ?? null,
      tookMs: run === null || run.finishedAt === null ? null : run.finishedAt - run.startedAt,
      runs: s.runs > 1 ? W.runsWords(s.runs) : null,
    };
    const attempts = s.attempts.map((a, i): StageRowModel => {
      const st = s.attemptStates[i] ?? 'done';
      const open = st === 'running' || st === 'late' || st === 'stalled';
      return {
        key: a.id,
        stage: s.stage,
        attempt: true,
        name: W.EARLIER_RUN,
        does: st === 'abandoned' ? W.ABANDONED_NOTE : '',
        state: stageStateWords(st, a.marked),
        tone: open ? rowTone(st, a, state, liveness) : 'dim',
        runId: a.id,
        startedAt: a.startedAt,
        tookMs: a.finishedAt === null ? null : a.finishedAt - a.startedAt,
        runs: null,
      };
    });
    return [head, ...attempts];
  });
}

/**
 * **The row the action bar acts on**: the open row the build is held by while it needs a hand (late,
 * stalled, held or with no heartbeat: its bar, as every run page's); else — only once a person has
 * picked it in *Stages*, or opened its link — an abandoned run, so *Mark failed* can tidy it (audited,
 * as any mark); else the open row, which draws no bar while on time. An abandoned run raises nothing
 * by itself: no bar until picked, never ahead of an open row that needs a hand, no *Wait* on it (its
 * quiet is history, not a stall to hold), and the rail and Health never count it.
 */
export function actionTargetOf(
  state: AerialBuildState<Run>,
  picked: Run['id'] | null,
): { run: Run; abandoned: boolean } | null {
  const held = state.phase === 'running' && state.current !== null ? state.current : null;
  const quiet = (l: LivenessView) =>
    l.state === 'late' ||
    l.state === 'stalled' ||
    l.state === 'waiting' ||
    l.state === 'notRecorded';
  if (held !== null && quiet(state.liveness)) return { run: held, abandoned: false };
  const chosen = picked === null ? undefined : state.abandoned.find((r) => r.id === picked);
  if (chosen !== undefined) return { run: chosen, abandoned: true };
  return held === null ? null : { run: held, abandoned: false };
}

// ── The sections each state draws ──────────────────────────────────────────────────────────────

/**
 * ***What to watch***: the full run's first hours, for the stage that is open — select's long steps
 * while it runs; the Planetary Computer, Fly's API and the slowest work tile while tiles runs; the
 * assembler's start (until its first write), its pace and the unfinished uploads while assemble runs;
 * verify's quiet steps while it runs; the unfinished uploads alone after assemble failed. Words,
 * never automation. A Fly log line names `flyApp` ({@link flyAppFor}) and the uploads' rclone lines
 * `bucket` ({@link imageryBucketFor}); each is left out without one.
 */
export function watchOf(
  state: AerialBuildState<Run>,
  campaign: string,
  flyApp: string | null,
  bucket: string | null,
): readonly W.WatchItem[] {
  return watchItemsOf(state, campaign, bucket).map((item) => ({
    ...item,
    commands: item.commands.flatMap((c) =>
      c.command !== W.FLY_LOGS
        ? [c]
        : flyApp === null
          ? []
          : [{ ...c, command: W.flyLogs(flyApp) }],
    ),
  }));
}

function watchItemsOf(
  state: AerialBuildState<Run>,
  campaign: string,
  bucket: string | null,
): readonly W.WatchItem[] {
  if (state.phase === 'running' && state.current !== null) {
    const run = state.current;
    switch (run.stage) {
      case 'select':
        return [W.WATCH_SELECT_STEPS];
      case 'tiles':
        return W.WATCH_TILES;
      case 'assemble': {
        // The start is watched until the assembler's first write.
        const writing = countOf(run.counts, AERIAL_COUNTS.bytesWritten) !== null;
        return [
          ...(writing ? [] : [W.WATCH_ASSEMBLER_START]),
          W.WATCH_PACE,
          W.watchUploads(campaign, bucket),
        ];
      }
      case 'verify':
        return [W.WATCH_VERIFY_STEPS];
    }
  }
  if ((state.phase === 'failed' || state.phase === 'refused') && state.stage === 'assemble') {
    return [W.watchUploads(campaign, bucket)];
  }
  return [];
}

/**
 * ***What to check***, while the open stage is quiet (late, stalled, held or with no heartbeat):
 * `relay` on assemble, whose quiet can be the laptop no longer passing the Machine's beats on.
 */
export function quietOf(
  state: AerialBuildState<Run>,
  liveness: LivenessView,
): { relay: boolean } | null {
  if (state.phase !== 'running' || state.current === null) return null;
  const quiet =
    liveness.state === 'late' ||
    liveness.state === 'stalled' ||
    liveness.state === 'waiting' ||
    liveness.state === 'notRecorded';
  return quiet ? { relay: state.current.stage === 'assemble' } : null;
}

/**
 * **Whether the build was narrowed when it started** — a pilot (its select takes `--cells`), or a
 * select or tiles row whose scope isn't the whole region (`--states`, `--cells`; `--from-current`
 * shows on tiles) — so the flags it was started with aren't known here, and core prints no line that
 * would run select again without them.
 */
export function narrowedOf(view: Pick<AerialBuildPageView, 'pilot' | 'stages'>): boolean {
  if (view.pilot) return true;
  return runsOf(view).some(
    (r) => (r.stage === 'select' || r.stage === 'tiles') && r.scope !== null && !r.scope.complete,
  );
}

/**
 * ***Your machine***: core's commands for the build — carry on, the stage that is open or stopped
 * alone, the log, Fly, and the stop line — drawn and copied exactly as core gives them. None once
 * built. A pilot whose name no row carries gets no run commands (core leaves them out), and says why.
 * A narrowed build gets no line that runs select again (core's rule), the stage after the last one
 * that finished instead of carry on, and says why.
 *
 * **Only on the console of the deployment the build recorded on** (D474): a build recorded on
 * production (`isProd`) gets `--prod` on its run lines, on production's console; on another console
 * (dev's, refreshed from production, or production's showing a build seeded from dev) its run lines
 * are left out and `elsewhere` says where to carry it on. A build with no row yet is taken as this
 * console's own. A console that can't tell which it is offers no run line either.
 */
export function machineOf(
  view: Pick<AerialBuildPageView, 'campaignId' | 'pilot' | 'pilotName' | 'stages'> & {
    isProd?: boolean;
    flyApp?: string | null;
  },
  state: AerialBuildState<Run>,
  consoleTier: ConsoleTier,
): {
  commands: CopyCommand[];
  pilotMissing: boolean;
  narrowed: boolean;
  elsewhere: string | null;
} | null {
  if (state.phase === 'built') return null;
  const narrowed = narrowedOf(view);
  const stage =
    state.phase === 'running' ||
    state.phase === 'failed' ||
    state.phase === 'refused' ||
    state.phase === 'checksFailed'
      ? state.stage
      : // Between stages, a narrowed build carries on by the next stage alone.
        narrowed && state.phase === 'between'
        ? state.next
        : null;
  const pilotMissing = view.pilot && view.pilotName === null;
  const recorded = recordedOn(view, consoleTier);
  const elsewhere =
    recorded === 'unknown' || consoleTier === 'unknown'
      ? W.MACHINE_CONSOLE_UNKNOWN
      : recorded !== consoleTier
        ? W.machineElsewhere(recorded)
        : null;
  const all = aerialCommands(
    view.campaignId,
    stage,
    view.pilotName,
    narrowed,
    recorded === 'production',
    flyAppFor(view, consoleTier),
  );
  return {
    // Elsewhere, the lines that run a stage are left out, and the Fly lines with them (this
    // console's app isn't the build's); the log stays.
    commands: elsewhere === null ? all : all.filter((c) => !RUNS_A_STAGE.test(c.command)),
    pilotMissing: pilotMissing && elsewhere === null,
    narrowed: narrowed && !pilotMissing && elsewhere === null,
    elsewhere,
  };
}

/** A line that runs a stage: core's `caffeinate -i scripts/aerial/run-aerial.sh …`. */
const RUNS_A_STAGE = /(^|\s)scripts\/aerial\/run-aerial\.sh\s/;

/** Where a build recorded, as its view says; a view that doesn't say is this console's own. */
function recordedOn(view: { isProd?: boolean }, consoleTier: ConsoleTier): ConsoleTier {
  return view.isProd === undefined ? consoleTier : view.isProd ? 'production' : 'dev';
}

/**
 * **The Fly app this console's lines may name for a build** (D474): the app its own deployment
 * states (`machineryAerial.build`'s `flyApp`), and only for a build recorded on this deployment; a
 * build recorded elsewhere cut on another deployment's app, and a console that can't tell which it
 * is on, or a view that names none, knows no app. `null`: no Fly line is drawn.
 */
export function flyAppFor(
  view: { isProd?: boolean; flyApp?: string | null },
  consoleTier: ConsoleTier,
): string | null {
  return ownFor(view, consoleTier) ? (view.flyApp ?? null) : null;
}

/**
 * **The bucket this console's rclone lines may name for a build** (D474), by {@link flyAppFor}'s
 * rule: the bucket its own deployment states (`machineryAerial.build`'s `imageryBucket`, which is
 * production's only on production, or on dev until the handover), and only for a build recorded
 * on this deployment. `null`: the uploads' rclone lines are left out, so no console lists or
 * aborts the uploads of a bucket that isn't its own.
 */
export function imageryBucketFor(
  view: { isProd?: boolean; imageryBucket?: string | null },
  consoleTier: ConsoleTier,
): string | null {
  return ownFor(view, consoleTier) ? (view.imageryBucket ?? null) : null;
}

/** Whether a build is this console's own: a console that can tell, and the build recorded on it. */
function ownFor(view: { isProd?: boolean }, consoleTier: ConsoleTier): boolean {
  return consoleTier !== 'unknown' && recordedOn(view, consoleTier) === consoleTier;
}

/**
 * Core's *What's up on Fly* line for a build (*What to check* draws it alone): the one listing with
 * no pipe, so never the stop line, on `flyApp` ({@link flyAppFor}). `null` for an id core gives no
 * commands for, or with no app.
 */
export function flyCommandOf(campaign: string, flyApp: string | null): CopyCommand | null {
  return (
    aerialCommands(campaign, null, null, false, false, flyApp).find(
      (c) => c.command.startsWith('fly machine list') && !c.command.includes('|'),
    ) ?? null
  );
}

/** Verify's checks as the *Checks* section lists them (checks failed, built): `null` before it ran. */
export function checksOf(
  state: AerialBuildState<Run>,
): { label: string; problems: number | null }[] | null {
  if (state.phase !== 'checksFailed' && state.phase !== 'built') return null;
  const verify = state.stages.find((s) => s.stage === 'verify')?.run ?? null;
  if (verify === null) return null;
  const h = aerialHeadline('verify', verify.counts);
  if (h.stage !== 'verify') return null;
  // An optional check (the pmtiles reader) is listed only once it reported.
  return h.checks
    .filter((c, i) => c.problems !== null || AERIAL_VERIFY_CHECKS[i]?.optional !== true)
    .map((c) => ({ label: c.label, problems: c.problems }));
}

/** The report's path (verify's note), for checks failed and built. */
export function reportOf(state: AerialBuildState<Run>): string | null {
  const verify = state.stages.find((s) => s.stage === 'verify')?.run ?? null;
  return verify === null ? null : aerialReportOf(verify.notes);
}

/** ***Afterwards*** — drawn only for a build built and checked: nothing verify refused is claimed. */
export type AfterwardsModel = {
  archive: string | null;
  sizeBytes: number | null;
  tiles: number | null;
  flown: { first: string; last: string } | null;
  cellsDated: number | null;
  offSeason: {
    total: number | null;
    noLeafOn: number | null;
    allTurned: number | null;
    keys: { why: AerialOffSeasonWhy; keys: string[] }[];
  };
  report: string | null;
};

export function afterwardsOf(state: AerialBuildState<Run>): AfterwardsModel | null {
  if (state.phase !== 'built') return null;
  const run = (stage: AerialBuildStage) => state.stages.find((s) => s.stage === stage)?.run ?? null;
  const select = run('select');
  const assemble = run('assemble');
  const verify = run('verify');
  const of = (r: Run | null, name: string) => (r === null ? null : countOf(r.counts, name));
  const noLeafOn = of(select, AERIAL_COUNTS.offSeasonNoLeafOn);
  const allTurned = of(select, AERIAL_COUNTS.offSeasonAllTurned);
  return {
    archive: assemble === null ? null : aerialArchiveOf(assemble.notes),
    sizeBytes: of(assemble, AERIAL_COUNTS.archiveBytes),
    tiles: of(assemble, AERIAL_COUNTS.tilesAddressed),
    flown: verify === null ? null : aerialFlownOf(verify.notes),
    cellsDated: of(assemble, AERIAL_COUNTS.cellsDated),
    offSeason: {
      total: noLeafOn === null && allTurned === null ? null : (noLeafOn ?? 0) + (allTurned ?? 0),
      noLeafOn,
      allTurned,
      keys: select === null ? [] : aerialOffSeasonOf(select.notes),
    },
    report: verify === null ? null : aerialReportOf(verify.notes),
  };
}

/** The log file's path, as *What to check* names it. */
export const logPathOf = aerialLogPath;

// ── The tail and *Outcome* ─────────────────────────────────────────────────────────────────────

/** The row the tail and *Outcome* show: the one picked in *Stages*, else the open one, else the shown. */
export function tailRunOf(state: AerialBuildState<Run>, picked: Run['id'] | null): Run | null {
  const all = state.stages.flatMap((s) => (s.run === null ? [] : [s.run, ...s.attempts]));
  return (
    (picked === null ? undefined : all.find((r) => r.id === picked)) ?? state.current ?? state.shown
  );
}

/**
 * The log's drawing state for a row: live while it writes, failed once failed or marked. An
 * abandoned row is open on the record but writes nothing more: its log is history, never live.
 */
export function tailStateOf(run: Run, abandoned = false): 'live' | 'finished' | 'failed' {
  if (run.status === 'failed' || run.marked) return 'failed';
  if (abandoned) return 'finished';
  return run.status === 'running' ? 'live' : 'finished';
}

// ── The builds list ────────────────────────────────────────────────────────────────────────────

/** A build row's liveness at `now`: its open row re-read from the inputs it carries. */
export function rowLivenessAt(
  row: Pick<AerialBuildRowView, 'liveness' | 'current'>,
  now: number,
  rule: LivenessRule = CORE_RULE,
): LivenessView {
  const inputs = row.current?.livenessInputs ?? null;
  return inputs === null ? row.liveness : rule(inputs.self, now);
}

/** A build's scope chip. */
export function scopeChip(row: Pick<AerialBuildRowView, 'pilot' | 'scope'>): RunChip {
  const label = row.pilot
    ? W.SCOPE_WORDS.pilot
    : row.scope !== null && !row.scope.complete
      ? W.SCOPE_WORDS.partial
      : W.SCOPE_WORDS.whole;
  return { label, tone: 'default' };
}

/**
 * **A build as the list draws it**, on the kit-candidate run row: the state chip (a running build's
 * by its open row re-read at `now`), the scope chip, the campaign id, the stage it reached and when
 * it started, and its age — a running build's quiet, else when it last reported.
 */
export function buildRowModel(
  row: AerialBuildRowView,
  now: number,
  timeZone?: string,
  rule: LivenessRule = CORE_RULE,
): RunRowModel {
  const liveness = rowLivenessAt(row, now, rule);
  const live = row.phase === 'running' && liveness.state !== 'finished' ? liveness.state : null;
  const state = ((): RunChip => {
    switch (row.phase) {
      case 'running':
        switch (live) {
          case 'late':
            return { label: W.BUILD_CHIP.late, tone: 'warn' };
          case 'stalled':
            return { label: W.BUILD_CHIP.stalled, tone: 'bad' };
          case 'waiting':
            return { label: W.BUILD_CHIP.waiting, tone: 'warn' };
          case 'notRecorded':
            return { label: W.BUILD_CHIP.notRecorded, tone: 'warn' };
          default:
            return { label: W.BUILD_CHIP.running, tone: 'lit' };
        }
      case 'between':
        return { label: W.BUILD_CHIP.between, tone: 'default' };
      case 'failed':
        return { label: W.BUILD_CHIP.failed, tone: 'bad' };
      case 'refused':
        return { label: W.BUILD_CHIP.refused, tone: 'bad' };
      case 'checksFailed':
        return { label: W.BUILD_CHIP.checksFailed, tone: 'bad' };
      case 'built':
        return { label: W.BUILD_CHIP.built, tone: 'ok' };
      case 'nothing':
        return { label: W.BUILD_CHIP.nothing, tone: 'dim' };
    }
  })();
  const stage = row.current?.stage ?? row.phaseStage;
  const reached = ((): string | null => {
    if (row.phase === 'built') return W.BADGE.built;
    if (stage === null) return null;
    switch (row.phase) {
      case 'running':
        return W.reachedWords(
          stage,
          live === null || live === 'notRecorded'
            ? W.STAGE_STATE_LOWER.running
            : W.STAGE_STATE_LOWER[live],
        );
      case 'between':
        return W.reachedWords(stage, 'finished');
      case 'failed':
        return W.reachedWords(stage, W.STAGE_STATE_LOWER.failed);
      case 'refused':
        return W.reachedWords(stage, W.STAGE_STATE_LOWER.refused);
      case 'checksFailed':
        return W.BADGE.checksFailed;
      default:
        return null;
    }
  })();
  const sub = [
    ...(reached === null ? [] : [reached]),
    W.startedAt(historyWhen(row.startedAt, now, timeZone)),
  ].join(' · ');
  const heard = row.lastHeartbeatAt;
  const age =
    live !== null && 'quietMs' in liveness
      ? shortAge(liveness.quietMs)
      : historyWhen(heard ?? row.startedAt, now, timeZone);
  return {
    id: row.campaignId,
    title: row.campaignId,
    state,
    kind: scopeChip(row),
    sub,
    age,
    live,
    rebuilt: false,
  };
}
