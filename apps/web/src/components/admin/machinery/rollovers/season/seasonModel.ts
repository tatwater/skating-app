import {
  DRY_RUN_COOLDOWN_MS,
  INACTIVE_SEASONS,
  RETENTION_REASONS,
  type RetentionReason,
  ROLLOVER_REFUSALS,
  recurrenceWindow,
  rolloverCountdown,
  runLiveness,
  seasonStartMs,
  standingRetryOf,
  standingWalkGoing,
  standingWindow,
} from '@skating/core';
import type { SplitPart as BarPart } from '@/components/kit/split-bar';
import { overviewHref } from '../../../overview/overviewLinks';
import { dayMonth, sameDay, timeParts } from '../../../shell/timeWords';
import { clock, tookWords } from '../../runs/runFormat';
import { passRunLiveness, passStopped } from '../passRule';
import type {
  MeasuredWalk,
  RolloverSeasonRow,
  RolloverSeasonsRead,
  StandingRunRow,
} from '../rolloversModel';
import { quietWords, seasonDay, walkStateOf } from '../rolloversPageModel';
import { SEED_COUNTS } from '../rolloversWords';
import * as W from './seasonWords';

/**
 * **A season's detail and the presses, pure** (B01-8h-2; W-B): the read's rows and the page's clock
 * in, every word and tone out. No clock of its own and no read. Liveness is core's (`runLiveness`
 * for a walk, `chainLiveness` for the pass's run, `standingWalkGoing`, `standingRetryOf`), judged on
 * the page's `now`; the windows and countdown are core's UTC days, their words named calendar days
 * (*1 Jul 2024*, never converted); a time of day is the viewer's clock (`timeZone`, the browser's
 * when absent), a daily check's time too.
 *
 * Counts and kinds, and a lake's name on the list: never a person.
 */

/** A standing seed, as `seasons` lists it for *By hand*. */
export type StandingSeedRow = RolloverSeasonsRead['seeds'][number];
/** The newest *Dry run now* press: when, never who. */
export type DryRunPress = NonNullable<RolloverSeasonsRead['lastDryRunPress']>;

const n = (x: number) => x.toLocaleString('en-US');

/** An event's day in the viewer's clock: *Today*, *5 Dec*, or *3 Jul 2025* in another year. */
export function dayWords(at: number, now: number, timeZone?: string): string {
  if (sameDay(at, now, timeZone)) return 'Today';
  const year = timeParts(at, timeZone).year;
  const dm = dayMonth(at, timeZone);
  return year === timeParts(now, timeZone).year ? dm : `${dm} ${year}`;
}

/** An event's day and time in the viewer's clock (*Today 11:20*, *5 Dec 11:20*). */
export function whenWords(at: number, now: number, timeZone?: string): string {
  return `${dayWords(at, now, timeZone)} ${clock(at, timeZone)}`;
}

/** The first day of the window the standing rule reads for a season (*1 Jul 2024* for 2027). */
export function windowFromWords(season: number): string {
  return seasonDay(seasonStartMs(season - INACTIVE_SEASONS));
}

// ── Which walk a season's detail shows ──────────────────────────────────────────────────────────

/**
 * A season the next rollover rolls into (or later) is a **preview**: its newest dry run. A season
 * already rolled into shows its **July pass** (the newest try; `null` when none ran).
 */
export function isPreview(season: number, now: number): boolean {
  return season >= rolloverCountdown(now).next;
}

export function walkOfSeason(row: RolloverSeasonRow, now: number): StandingRunRow | null {
  return isPreview(row.season, now) ? row.dryRun : row.standing;
}

// ── A walk's state ──────────────────────────────────────────────────────────────────────────────

export type WalkState =
  | { kind: 'done' }
  | { kind: 'running'; line: string }
  /** Amber: quiet, stalled, failed or marked failed — its lines say how far it got and what's next. */
  | { kind: 'trouble'; lines: string[] };

const RUN_KIND = 'standing_rollover';

/**
 * A walk's state at `now`: done; running (its page and bodies so far); or trouble — a beat that is
 * late, stalled or held, a walk that failed or was marked failed. A July walk's trouble ends with
 * what follows by core's `standingRetryOf` on the season's window end (the next daily check, or next
 * July — no press, D419); a dry run's with when another can start.
 */
export function walkState(
  walk: StandingRunRow,
  now: number,
  windowEndMs: number | null,
  timeZone?: string,
): WalkState {
  const failed = walk.status === 'failed' || walk.markedFailed;
  const live = runLiveness(
    {
      kind: RUN_KIND,
      status: walk.status,
      ...(walk.progressAt !== null && { progressAt: walk.progressAt }),
      ...(walk.markedFailed && { markedFailed: true }),
      ...(walk.stallWaitUntil !== null && { stallWaitUntil: walk.stallWaitUntil }),
    },
    now,
  );
  if (!failed && walk.status === 'succeeded') return { kind: 'done' };
  // Past the stale bound (core's `standingWalkGoing`, the row's and the server's one rule) a
  // `running` row is dead, however its beats read: it says where it stopped, never *Running*.
  const dead = !failed && walkStateOf(walk, now) === 'stopped';
  if (!failed && !dead && (live.state === 'running' || live.state === 'notRecorded')) {
    return { kind: 'running', line: W.runningLine(walk.counts.pages, walk.counts.scanned) };
  }
  const lines: string[] = [];
  if (failed || dead) {
    lines.push(W.stoppedAt(walk.counts.pages, walk.counts.scanned));
    if (dead && 'quietMs' in live && live.quietMs !== null) {
      lines.push(W.quietFor(quietWords(live.quietMs)));
    }
  } else if (live.state === 'late' || live.state === 'stalled' || live.state === 'waiting') {
    lines.push(W.runningLine(walk.counts.pages, walk.counts.scanned));
    lines.push(W.quietFor(quietWords(live.quietMs)));
    if (live.state === 'late') lines.push(W.MAY_STILL_GO);
    if (live.state === 'waiting' && live.waitUntil !== null) {
      lines.push(W.heldUntil(clock(live.waitUntil, timeZone)));
    }
  }
  if (walk.applied && windowEndMs !== null) {
    const retry = standingRetryOf(windowEndMs, now, {
      status: failed ? 'failed' : walk.status,
      startedAt: walk.startedAt,
      progressAt: walk.progressAt,
    });
    if (retry === 'nextJuly') lines.push(W.RETRY_NEXT_JULY);
    else if (failed || dead) lines.push(W.retryNextCheck(now, timeZone));
    else if (live.state !== 'late') lines.push(W.RETRY_AFTER_QUIET);
  } else if (!walk.applied) {
    if (failed || dead) lines.push(W.DRY_STOPPED);
    else if (live.state !== 'late') lines.push(W.DRY_QUIET);
  }
  return { kind: 'trouble', lines };
}

/**
 * A walk's state in one word (a stat's value), by the page's one rule (`walkStateOf`, the job row's
 * and the list's): a late walk still beating reads *Running* (amber, its quiet in the lines), a walk
 * that failed *Failed*, one past the stale bound *Stopped* — never a second answer beside the row's.
 */
export function walkWord(walk: StandingRunRow, now: number): string {
  const s = walkStateOf(walk, now);
  return s === 'going' ? W.WALK_STATE.running : W.WALK_STATE[s];
}

// ── The split ───────────────────────────────────────────────────────────────────────────────────

export type SplitPart = {
  key: RetentionReason | 'failed' | 'dormant';
  label: string;
  value: number;
  /** Amber: bodies the walk couldn't decide. */
  warn?: true;
  /** The dormant part's line: how many came over from an earlier try (a restarted July pass). */
  sub?: string;
};

/**
 * **The walk's split of the active bodies**, in the order the rule counts them (core's
 * `RETENTION_REASONS`, so each is the bodies it kept that nothing before it did; lake cams only on a
 * walk that counted them, D740),
 * then the undecided (amber, only when there are any), then the dormant — `null` when the walk
 * never wrote its active count (a split of nothing is never drawn).
 */
export function splitOf(walk: StandingRunRow, season: number | null): SplitPart[] | null {
  if (walk.counts.active === null) return null;
  const from = season === null ? null : windowFromWords(season);
  const parts: SplitPart[] = [];
  for (const reason of RETENTION_REASONS) {
    if (reason === 'lake_cam' && walk.retainedBy.lake_cam === undefined) continue;
    const label =
      reason === 'activity'
        ? from === null
          ? 'Use in the window'
          : W.REASON_WORDS.activity(from)
        : W.REASON_WORDS[reason];
    parts.push({
      key: reason,
      label: parts.length === 0 ? W.keptBy(label) : label,
      value: walk.retainedBy[reason] ?? 0,
    });
  }
  if ((walk.counts.failed ?? 0) > 0) {
    parts.push({ key: 'failed', label: W.KEY_FAILED, value: walk.counts.failed ?? 0, warn: true });
  }
  const carried = walk.counts.carried ?? 0;
  parts.push({
    key: 'dormant',
    label: W.keyDormant(walk.applied),
    value: walk.counts.dormant ?? 0,
    ...(carried > 0 && { sub: W.carriedLine(carried) }),
  });
  return parts;
}

/**
 * The split on the kit's bar: the dormant part hatched and keyed at the far end (the outcome, not a
 * cause), the undecided amber, the reasons on the gray ramp in the rule's order.
 */
export function splitBarParts(parts: readonly SplitPart[]): BarPart[] {
  return parts.map((p) => ({
    key: p.key,
    label: p.label,
    value: p.value,
    ...(p.key === 'dormant'
      ? { tone: 'hatched' as const, trailing: true }
      : p.warn === true && { tone: 'warn' as const }),
    ...(p.sub !== undefined && { sub: p.sub }),
  }));
}

// ── The stats ───────────────────────────────────────────────────────────────────────────────────

export type StatView = {
  key: 'dormant' | 'useFrom' | 'when' | 'status';
  label: string;
  value: string;
  unit?: string;
  sub?: string;
  tone?: 'warn';
};

function dormantStat(
  walk: StandingRunRow | null,
  preview: boolean,
  state: WalkState | null,
): StatView {
  const label = walk?.applied ? W.STAT_MADE_DORMANT : W.STAT_GOING_DORMANT;
  if (walk === null) {
    return {
      key: 'dormant',
      label,
      value: W.EMPTY,
      sub: preview ? W.SUB_NO_DRY_RUN : W.SUB_NO_JULY_PASS,
    };
  }
  const sub =
    state?.kind === 'running'
      ? W.SUB_SO_FAR
      : state?.kind === 'trouble'
        ? W.SUB_BEFORE_STOP
        : walk.applied
          ? W.SUB_IN_JULY
          : W.SUB_AS_OF_DRY_RUN;
  if (walk.counts.dormant === null) return { key: 'dormant', label, value: W.NOT_RECORDED, sub };
  return {
    key: 'dormant',
    label,
    value: n(walk.counts.dormant),
    ...(walk.counts.active !== null && { unit: W.ofActive(walk.counts.active) }),
    sub,
    ...(state?.kind === 'trouble' && { tone: 'warn' as const }),
  };
}

function windowFromStat(season: number): StatView {
  return {
    key: 'useFrom',
    label: W.STAT_USE_FROM,
    value: windowFromWords(season),
    sub: W.lastSeasons(INACTIVE_SEASONS),
  };
}

/** *Last dry run* (its time and day) for a preview; *The July pass* (its state and day) for a past season. */
function whenStat(
  walk: StandingRunRow | null,
  preview: boolean,
  state: WalkState | null,
  now: number,
  timeZone?: string,
): StatView {
  if (preview) {
    if (walk === null)
      return { key: 'when', label: W.STAT_LAST_DRY_RUN, value: W.EMPTY, sub: W.SUB_NO_DRY_RUN };
    return {
      key: 'when',
      label: W.STAT_LAST_DRY_RUN,
      value: clock(walk.startedAt, timeZone),
      sub: dayWords(walk.startedAt, now, timeZone),
    };
  }
  if (walk === null || state === null) {
    return {
      key: 'when',
      label: W.STAT_JULY_PASS,
      value: W.WALK_STATE.notRun,
      sub: W.SUB_NO_JULY_PASS,
    };
  }
  return {
    key: 'when',
    label: W.STAT_JULY_PASS,
    value: walkWord(walk, now),
    sub: dayWords(walk.startedAt, now, timeZone),
    ...(state.kind === 'trouble' && { tone: 'warn' as const }),
  };
}

// ── Corpus standing ─────────────────────────────────────────────────────────────────────────────

/** How the list section stands before any page is read. */
export type ListFacts = {
  runId: string;
  applied: boolean;
  dormant: number | null;
  /** Pages the walk kept (at its last beat); `0` for none. */
  pages: number;
  /**
   * `pages`: the list can be opened; `empty`: nothing goes dormant; `noneKept`: dormant bodies but no
   * list (a run from before the list was kept); `soon`: a running walk with no page yet.
   */
  kind: 'pages' | 'empty' | 'noneKept' | 'soon';
  why: string | null;
  /** The Corpus library's dormant lane: a July pass only (a preview's bodies aren't dormant yet). */
  dormantNowHref: string | null;
};

export type StandingView =
  | { kind: 'none'; line: string }
  | {
      kind: 'walk';
      runId: string;
      runHref: string;
      applied: boolean;
      title: string;
      meta: string;
      state: WalkState;
      split: SplitPart[] | null;
      /** *Put-ins* names the count a put-in kept and nothing before it did (from the split); `null` when unrecorded. */
      putInsKept: number | null;
      /** The same for *Lake cams*; `null` also for a walk from before they counted. */
      lakeCamsKept: number | null;
      list: ListFacts;
    };

/** The section head's line: when, how long, how many pages, and *nothing written* for a dry run. */
function metaOf(walk: StandingRunRow, state: WalkState, now: number, timeZone?: string): string {
  const parts = [whenWords(walk.startedAt, now, timeZone)];
  if (state.kind === 'running') parts.push(W.RUNNING_NOW);
  else if (walk.finishedAt !== null) parts.push(tookWords(walk.finishedAt - walk.startedAt));
  if (walk.counts.pages !== null) parts.push(W.pagesWords(walk.counts.pages));
  if (!walk.applied) parts.push(W.NOTHING_WRITTEN);
  return parts.join(' · ');
}

function listFacts(walk: StandingRunRow, state: WalkState, season: number | null): ListFacts {
  const dormant = walk.counts.dormant;
  const kind: ListFacts['kind'] =
    walk.dormantPages > 0
      ? 'pages'
      : dormant === 0
        ? 'empty'
        : state.kind === 'running'
          ? 'soon'
          : // A walk that failed or stopped makes no more pages: never *the first page shows up*.
            'noneKept';
  return {
    runId: walk.runId,
    applied: walk.applied,
    dormant,
    pages: walk.dormantPages,
    kind,
    why:
      season === null
        ? null
        : W.listWhy(windowFromWords(season), walk.retainedBy.lake_cam !== undefined),
    dormantNowHref: walk.applied ? overviewHref({ kind: 'corpus', lane: 'inactive' }) : null,
  };
}

export function standingViewOf(
  walk: StandingRunRow | null,
  season: number | null,
  noWalk: string,
  windowEndMs: number | null,
  now: number,
  timeZone?: string,
): StandingView {
  if (walk === null) return { kind: 'none', line: noWalk };
  const state = walkState(walk, now, windowEndMs, timeZone);
  const split = splitOf(walk, season);
  return {
    kind: 'walk',
    runId: walk.runId,
    runHref: overviewHref({ kind: 'machinery', run: walk.runId, listedIn: 'corpus' }),
    applied: walk.applied,
    title: W.standingTitle(walk.applied),
    meta: metaOf(walk, state, now, timeZone),
    state,
    split,
    putInsKept: split === null ? null : (walk.retainedBy.put_in ?? 0),
    lakeCamsKept: split === null ? null : (walk.retainedBy.lake_cam ?? null),
    list: listFacts(walk, state, season),
  };
}

// ── Hazard recurrence ───────────────────────────────────────────────────────────────────────────

/** The page's one stopped rule (`../passRule`), re-exported for the detail's callers. */
export { passRunLiveness, passStopped };

export type RecurrenceView = {
  line: string;
  tone: 'default' | 'warn';
  /** Under the line: the run's steps, bodies stepped over, a resume's note. */
  facts: string[];
  link: { label: string; href: string } | null;
};

export function recurrenceViewOf(
  row: RolloverSeasonRow,
  now: number,
  timeZone?: string,
): RecurrenceView {
  const pass = row.pass;
  const { current } = rolloverCountdown(now);
  if (pass === null) {
    return {
      // Inside 1–7 July before the check has started it: not started, never *none on record*.
      line:
        row.season > current || (row.season === current && recurrenceWindow(now).inWindow)
          ? W.PASS_NOT_STARTED
          : W.PASS_NONE_PAST,
      tone: 'default',
      facts: [],
      link: null,
    };
  }
  const facts: string[] = [];
  const steps = pass.run?.steps ?? null;
  if (steps !== null && pass.state !== 'computing') facts.push(W.stepsWords(steps));
  if (pass.skippedBodies > 0) facts.push(W.steppedOver(pass.skippedBodies));
  const recurrence = { kind: 'corpus' as const, task: 'preIcePass' as const, lane: 'recurrence' };
  switch (pass.state) {
    case 'computing': {
      if (passStopped(pass, now)) {
        return {
          line: W.PASS_STOPPED,
          tone: 'warn',
          facts: [...facts, row.season === current ? W.PASS_STOPPED_NOW : W.PASS_STOPPED_PAST],
          link: null,
        };
      }
      const live = passRunLiveness(pass, now);
      if (live === 'quiet' && pass.run?.progressAt != null) {
        return {
          line: W.passQuiet(quietWords(now - pass.run.progressAt)),
          tone: 'warn',
          facts,
          link: null,
        };
      }
      return { line: W.passComputing(steps), tone: 'default', facts, link: null };
    }
    case 'open':
      return {
        line: W.passOpened(
          dayMonth(pass.openedAt ?? pass.startedAt, timeZone),
          pass.decided,
          pass.total,
        ),
        tone: 'default',
        facts,
        link: { label: W.CORPUS_DECIDE, href: overviewHref(recurrence) },
      };
    case 'done':
      return {
        line: W.passDone(dayMonth(pass.doneAt ?? pass.startedAt, timeZone)),
        tone: 'default',
        facts,
        link: { label: W.CORPUS_DECISIONS, href: overviewHref({ ...recurrence, tab: 'promoted' }) },
      };
    case 'ended':
      return {
        line: W.passEnded(pass.endedOpen ?? 0),
        tone: 'default',
        facts,
        link: { label: W.CORPUS_DECISIONS, href: overviewHref({ ...recurrence, tab: 'promoted' }) },
      };
  }
}

// ── The detail ──────────────────────────────────────────────────────────────────────────────────

export type GateRow = { label: string; value: string };
/** The gates, their days named and their check times the viewer's clock on the day they act. */
export const gatesOf = (now: number, timeZone?: string): GateRow[] => [
  { label: W.GATE_RECURRENCE, value: W.gateRecurrenceText(now, timeZone) },
  { label: W.GATE_STANDING, value: W.gateStandingText(now, timeZone) },
  { label: W.GATE_BY_HAND, value: W.GATE_BY_HAND_TEXT },
];

export type SeedView = {
  runId: string;
  status: string;
  tone: 'default' | 'warn';
  applied: string | null;
  /** When it started: the time in the viewer's clock, and its day. */
  time: string;
  day: string;
  counts: { name: string; value: string }[];
};

export type DetailView =
  | {
      kind: 'season';
      season: number;
      preview: boolean;
      stats: StatView[];
      standing: StandingView;
      recurrence: RecurrenceView;
    }
  /** A *By hand* dry run: its stats and its standing, no season's recurrence. */
  | { kind: 'walk'; season: number | null; stats: StatView[]; standing: StandingView }
  | { kind: 'seed'; seed: SeedView }
  /** A *By hand* row the read doesn't hold (a link naming an old or unknown run). */
  | { kind: 'missing'; runHref: string }
  /** A season asked by URL outside the read's range. */
  | { kind: 'outOfRange'; season: number };

export function seedViewOf(seed: StandingSeedRow, now: number, timeZone?: string): SeedView {
  return {
    runId: seed.runId,
    status:
      seed.status === 'running'
        ? W.WALK_STATE.running
        : seed.status === 'failed'
          ? W.WALK_STATE.failed
          : W.WALK_STATE.done,
    tone: seed.status === 'failed' ? 'warn' : 'default',
    applied: seed.applied === null ? null : seed.applied ? W.SEED_APPLIED : W.SEED_DRY,
    time: clock(seed.startedAt, timeZone),
    day: dayWords(seed.startedAt, now, timeZone),
    // Only the names the seed script writes, in its order, in words (`SEED_COUNTS`): never a raw name.
    counts: seed.counts.flatMap((c) => {
      const words = SEED_COUNTS[c.name];
      return words === undefined ? [] : [{ name: words.label, value: n(c.value) }];
    }),
  };
}

export type DetailInput = {
  selection: { kind: 'season'; season: number } | { kind: 'walk'; runId: string };
  row: RolloverSeasonRow | null;
  walk: StandingRunRow | null;
  seed: StandingSeedRow | null;
  now: number;
  timeZone?: string;
};

export function detailViewOf({
  selection,
  row,
  walk,
  seed,
  now,
  timeZone,
}: DetailInput): DetailView {
  if (selection.kind === 'walk') {
    if (walk !== null) {
      const season = row?.season ?? null;
      const state = walkState(
        walk,
        now,
        walk.applied ? (row?.standingWindowEndMs ?? null) : null,
        timeZone,
      );
      const stats: StatView[] = [dormantStat(walk, !walk.applied, state)];
      if (season !== null) stats.push(windowFromStat(season));
      stats.push({
        key: 'when',
        label: W.STAT_STARTED,
        value: clock(walk.startedAt, timeZone),
        sub: dayWords(walk.startedAt, now, timeZone),
      });
      stats.push({
        key: 'status',
        label: W.STAT_STATUS,
        value: walkWord(walk, now),
        ...(state.kind === 'trouble' && { tone: 'warn' as const }),
      });
      return {
        kind: 'walk',
        season,
        stats,
        standing: standingViewOf(
          walk,
          season,
          W.NO_WALK_PAST,
          row?.standingWindowEndMs ?? null,
          now,
          timeZone,
        ),
      };
    }
    if (seed !== null && seed.runId === selection.runId) {
      return { kind: 'seed', seed: seedViewOf(seed, now, timeZone) };
    }
    return {
      kind: 'missing',
      runHref: overviewHref({ kind: 'machinery', run: selection.runId, listedIn: 'corpus' }),
    };
  }
  if (row === null) return { kind: 'outOfRange', season: selection.season };
  const preview = isPreview(row.season, now);
  const shown = walkOfSeason(row, now);
  const windowEnd = preview ? null : row.standingWindowEndMs;
  const state = shown === null ? null : walkState(shown, now, windowEnd, timeZone);
  const noWalk = preview
    ? W.NO_WALK_PREVIEW
    : now < seasonStartMs(row.season) ||
        (row.season === rolloverCountdown(now).current && standingWindow(now).inWindow)
      ? W.NO_WALK_NOT_YET
      : W.NO_WALK_PAST;
  return {
    kind: 'season',
    season: row.season,
    preview,
    stats: [
      dormantStat(shown, preview, state),
      windowFromStat(row.season),
      whenStat(shown, preview, state, now, timeZone),
    ],
    standing: standingViewOf(shown, row.season, noWalk, windowEnd, now, timeZone),
    recurrence: recurrenceViewOf(row, now, timeZone),
  };
}

// ── The presses ─────────────────────────────────────────────────────────────────────────────────

/**
 * Why *Dry run now* would be refused at `now`, from the read, in the server's own words (core's
 * `ROLLOVER_REFUSALS`, the same order `dryRunStanding` asks them): inside 1–14 July; a dry run into
 * next July still going; this season's July pass still going; a dry run that **succeeded** within the
 * week (a failed one starts no wait). `null` when the read sees nothing in the way.
 */
export function dryRunRefusal(seasons: RolloverSeasonsRead, now: number): string | null {
  const { current, next } = rolloverCountdown(now);
  const dry = seasons.seasons.find((s) => s.season === next)?.dryRun ?? null;
  const july = seasons.seasons.find((s) => s.season === current)?.standing ?? null;
  if (standingWindow(now).inWindow) return ROLLOVER_REFUSALS.dryRunInWindow;
  if (standingWalkGoing(dry, now)) return ROLLOVER_REFUSALS.dryRunRunning;
  if (standingWalkGoing(july, now)) return ROLLOVER_REFUSALS.julyPassRunning;
  if (
    dry !== null &&
    dry.status === 'succeeded' &&
    dry.finishedAt !== null &&
    now - dry.finishedAt < DRY_RUN_COOLDOWN_MS
  ) {
    return ROLLOVER_REFUSALS.dryRunRecent;
  }
  return null;
}

/**
 * Whether *Resume the pass* is drawn (V4 (a), D414): this season's pass (the one `resumePass`
 * resumes, the season `now` is in) is `computing` and its run has stopped, closed or has none on
 * record. Never otherwise — not as a disabled button.
 */
export function resumeShown(seasons: RolloverSeasonsRead | null | undefined, now: number): boolean {
  if (seasons === null || seasons === undefined) return false;
  const { current } = rolloverCountdown(now);
  const pass = seasons.seasons.find((s) => s.season === current)?.pass ?? null;
  return passStopped(pass, now);
}

function whenFinished(at: number, now: number, timeZone?: string): string {
  const day = dayWords(at, now, timeZone);
  return day === 'Today' ? 'earlier today' : `on ${day}`;
}

/** The expense warning before *Dry run now*, from the last measured walk (`null`: not measured yet). */
export function costWords(measured: MeasuredWalk | null, now: number, timeZone?: string): string {
  if (measured === null) return W.COST_UNMEASURED;
  return W.costMeasured({
    which: measured.applied ? 'july' : 'dry',
    when: whenFinished(measured.finishedAt, now, timeZone),
    scanned: measured.scanned,
    pages: measured.pages,
    bytesRead: measured.bytesRead,
    tookMs: measured.finishedAt - measured.startedAt,
  });
}

/** How long the last measured walk took, roughly, for the landing's line (`null`: not measured). */
export function expectedTook(measured: MeasuredWalk | null): string | null {
  return measured === null ? null : W.durationWords(measured.finishedAt - measured.startedAt);
}
