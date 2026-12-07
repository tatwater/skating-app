import {
  type JobWindow,
  nextStandingCheckMs,
  RECURRENCE_ADVISORIES_PUBLIC,
  recurrenceWindow,
  rolloverCountdown,
  runLiveness,
  STANDING_STALE_MS,
  type StandingRetry,
  type StandingWalkFacts,
  seasonStartMs,
  standingRetryOf,
  standingWalkGoing,
  standingWindow,
} from '@skating/core';

import type { RunBarState } from '@/components/kit/run-bar';

import { shortWhen, tookWords } from '../crons/cronFormat';
import type { CronTone } from '../crons/cronModel';
import { lastTickOf, readingOf } from '../health/healthModel';
import type { HealthCronView } from '../machineryTypes';
import { HEALTH_WORD_TITLE } from '../words/machineryWords';
import { passRunLiveness, passStopped } from './passRule';
import type {
  MeasuredWalk,
  PassRow,
  RolloverSeasonRow,
  RolloverSeasonsRead,
  StandingRunRow,
} from './rolloversModel';
import type { RolloversSelection } from './rolloversSearch';
import * as R from './rolloversWords';

/**
 * **Machinery › Rollovers' model** (B01-8h-2, W-A): every word and tone the page draws, from
 * `seasons`, the console's one Health summary and core's rules, each a pure function of an instant —
 * so a story, a test and the page judge alike, in any time zone.
 *
 * - **A season's days are UTC days** (the windows, the countdown, *day 3 of the window*, *1 Jul
 *   2027*): the math is core's (`standingWindow`, `recurrenceWindow`, `rolloverCountdown`), the words
 *   {@link utcDay} — so a console-wide move to the viewer's own day changes this file's formatters
 *   and nothing else. **An event's day and time are the viewer's** (a dry run's or seed's day, what
 *   measured the expected time, *Checked 03:05*, the next check: {@link eventDay}, `shortWhen`, with
 *   the zone passed in). The head says which is which, once.
 * - **Liveness** is core's: a walk's `runLiveness` (late and stalled amber), whether it is still going
 *   by its last beat (`standingWalkGoing`), what follows a failed or stopped July walk
 *   (`standingRetryOf`: the next check, or next July — no press, D419), a pass's run by
 *   `chainLiveness`.
 * - **Nothing here is red.** Trouble that clears itself, or waits on a person, is amber; the only red
 *   on the page is a Health verdict the summary carried (a row's square and its *checked* cell).
 * - **Counts and kinds**; never a person, never an internal name.
 */

export type JobKey = 'standing' | 'recurrence';
export const JOB_KEYS: readonly JobKey[] = ['standing', 'recurrence'];

const DAY = 86_400_000;

// ── Days, as the page writes them (UTC) ─────────────────────────────────────────────────────────

const UTC_PARTS = new Intl.DateTimeFormat('en-US', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

function utcParts(at: number) {
  const parts = UTC_PARTS.formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { day: get('day'), month: get('month'), year: get('year') };
}

/** A UTC day: *1 Jul 2027*. */
export function utcDay(at: number): string {
  const p = utcParts(at);
  return `${p.day} ${p.month} ${p.year}`;
}
/** A UTC day without its year: *14 Oct*. */
export function utcDayShort(at: number): string {
  const p = utcParts(at);
  return `${p.day} ${p.month}`;
}
const eventParts = (at: number, timeZone?: string) => {
  const parts = new Intl.DateTimeFormat('en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(timeZone !== undefined && { timeZone }),
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { day: get('day'), month: get('month'), year: get('year') };
};
/** An event's day in the viewer's clock: *14 Oct 2026*. */
export function eventDay(at: number, timeZone?: string): string {
  const p = eventParts(at, timeZone);
  return `${p.day} ${p.month} ${p.year}`;
}
/** An event's day in the viewer's clock, without its year: *14 Oct*. */
export function eventDayShort(at: number, timeZone?: string): string {
  const p = eventParts(at, timeZone);
  return `${p.day} ${p.month}`;
}
/** The winter a season rolls into: *2027–28*. */
export const seasonSpan = (season: number) =>
  `${season}–${String((season + 1) % 100).padStart(2, '0')}`;

const fig = (x: number) => x.toLocaleString('en-US');

/**
 * An expected walk's length, rough: to the minute once it's a minute or more (*about 43 m*, *about 1 h
 * 6 m*), never *about 43 m 00*; under a minute, as the runs write it.
 */
export function roughTook(ms: number): string {
  const minutes = Math.round(Math.max(0, ms) / 60_000);
  if (minutes < 1) return tookWords(ms);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m} m` : m === 0 ? `${h} h` : `${h} h ${m} m`;
}

/** A quiet's length, for *No word for …*: *4 min*, *1 h 12 min*. */
export function quietWords(ms: number): string {
  const minutes = Math.max(1, Math.floor(Math.max(0, ms) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

// ── Walks and passes, judged ───────────────────────────────────────────────────────────────────

/** What core's walk rules read of a walk row. */
export const walkFacts = (walk: StandingRunRow): StandingWalkFacts => ({
  status: walk.status,
  startedAt: walk.startedAt,
  progressAt: walk.progressAt,
});

/**
 * A standing walk at `now`: `going` (running and beating inside the stale bound), `stopped` (still
 * `running` on its row but silent past it — the next check closes it), `failed`, or `done`.
 */
export type WalkState = 'going' | 'stopped' | 'failed' | 'done';
export function walkStateOf(walk: StandingRunRow, now: number): WalkState {
  if (walk.status === 'succeeded') return 'done';
  // Marked failed by hand is failed, whatever its row still says (as the detail reads it).
  if (walk.status === 'failed' || walk.markedFailed) return 'failed';
  return standingWalkGoing(walkFacts(walk), now) ? 'going' : 'stopped';
}

/** A going walk's liveness: core's `runLiveness` for its kind (late and stalled are amber). */
export function walkLivenessOf(walk: StandingRunRow, now: number) {
  return runLiveness(
    {
      kind: 'standing_rollover',
      status: walk.status,
      ...(walk.progressAt !== null && { progressAt: walk.progressAt }),
      ...(walk.markedFailed && { markedFailed: true }),
      ...(walk.stallWaitUntil !== null && { stallWaitUntil: walk.stallWaitUntil }),
    },
    now,
  );
}

/** The daily check that would start a failed or stopped July walk again (core's rule's instant). */
export function retryCheckAt(walk: StandingRunRow, now: number): number {
  const deadAt =
    walk.status === 'running' ? (walk.progressAt ?? walk.startedAt) + STANDING_STALE_MS : now;
  return nextStandingCheckMs(Math.max(now, deadAt));
}

/** What follows a failed or stopped July walk: core's `standingRetryOf` on its season's window end. */
export function retryOf(row: RolloverSeasonRow, walk: StandingRunRow, now: number): StandingRetry {
  return standingRetryOf(row.standingWindowEndMs, now, walkFacts(walk));
}

/**
 * A computing pass's run at `now`: `running`, `quiet` (no word for a while, amber), or `stopped` — its
 * chain stopped or closed, or no run on record — the state *Resume the pass* acts on (D414).
 */
export type PassRunState = 'running' | 'quiet' | 'stopped';
export function passRunStateOf(pass: PassRow, now: number): PassRunState {
  // The page's one stopped rule (`passRule`): the press and every *Stopped* agree.
  if (passStopped(pass, now)) return 'stopped';
  return passRunLiveness(pass, now) === 'quiet' ? 'quiet' : 'running';
}

const rowOf = (seasons: RolloverSeasonsRead, season: number) =>
  seasons.seasons.find((s) => s.season === season) ?? null;

/** A job's window at `now`. */
export const windowOf = (key: JobKey, now: number): JobWindow =>
  key === 'standing' ? standingWindow(now) : recurrenceWindow(now);

// ── The countdown ──────────────────────────────────────────────────────────────────────────────

export type CountdownView = {
  value: string;
  unit: string;
  sub: string;
  /** Inside the job's window: which UTC day of it (1-based); else `null`. */
  dayOfWindow: number | null;
  /** Outside it: whole UTC days to the next 1 July; else `null`. */
  daysToNext: number | null;
};

/**
 * A job's countdown at `now`: inside its window *Day 3 · of 14 · Into 2027–28*; else *260 ·
 * days · To 1 Jul 2027* — core's window and `rolloverCountdown`, the words apart.
 */
export function countdownOf(key: JobKey, now: number): CountdownView {
  const w = windowOf(key, now);
  if (w.inWindow) {
    const day = Math.floor((now - w.windowStartMs) / DAY) + 1;
    return {
      value: R.dayOf(day),
      unit: R.ofWindow(Math.round((w.windowEndMs - w.windowStartMs) / DAY)),
      sub: R.into(seasonSpan(w.season)),
      dayOfWindow: day,
      daysToNext: null,
    };
  }
  const c = rolloverCountdown(now);
  return {
    value: fig(c.daysToNext),
    unit: R.daysUnit(c.daysToNext),
    sub: R.toJuly(utcDay(seasonStartMs(c.next))),
    dayOfWindow: null,
    daysToNext: c.daysToNext,
  };
}

// ── A job row's middle: the expected run, live, or its trouble ─────────────────────────────────

/** The row's bar: the kit's run bar's states. */
export type BarView = RunBarState;

export type Tone = 'default' | 'live' | 'warn';

export type DurationView = {
  kick: string;
  kickTone: Tone;
  main: string;
  right: string | null;
  bar: BarView;
  foot: string;
  footTone: 'default' | 'warn';
};

const fillOf = (page: number | null, of: number | null) =>
  page === null || of === null || of <= 0 ? null : Math.min(1, Math.max(0, page / of));

function expectedView(measured: MeasuredWalk | null, timeZone?: string): DurationView {
  if (measured === null) {
    return {
      kick: R.EXPECTED,
      kickTone: 'default',
      main: R.NOT_MEASURED,
      right: null,
      bar: { kind: 'none' },
      foot: R.NOT_MEASURED_FOOT,
      footTone: 'default',
    };
  }
  const day = eventDayShort(measured.finishedAt, timeZone);
  return {
    kick: R.EXPECTED,
    kickTone: 'default',
    main: R.about(roughTook(measured.finishedAt - measured.startedAt)),
    right: measured.pages === null ? null : R.pages(measured.pages),
    bar: { kind: 'full' },
    foot: measured.applied ? R.measuredByJuly(day) : R.measuredByDry(day),
    footTone: 'default',
  };
}

function liveWalkView(
  walk: StandingRunRow,
  measured: MeasuredWalk | null,
  now: number,
  timeZone?: string,
): DurationView {
  const live = walkLivenessOf(walk, now);
  const expectedPages = measured?.pages ?? null;
  const dry = !walk.applied;
  const late = live.state === 'late' || live.state === 'stalled' || live.state === 'waiting';
  const foot =
    live.state === 'notRecorded'
      ? R.NO_BEAT_YET
      : live.state === 'late'
        ? R.quietFor(quietWords(live.quietMs))
        : live.state === 'stalled'
          ? R.quietStalled(quietWords(live.quietMs))
          : live.state === 'waiting' && live.waitUntil !== null
            ? R.waitingUntil(shortWhen(live.waitUntil, now, timeZone))
            : R.liveCounts(walk.counts.retained ?? 0, walk.counts.dormant ?? 0, dry);
  return {
    kick: dry ? R.DRY_RUN : R.RUNNING,
    kickTone: late ? 'warn' : 'live',
    main: tookWords(now - walk.startedAt),
    right: walk.counts.pages === null ? null : R.pageOf(walk.counts.pages, expectedPages),
    bar: { kind: 'live', fill: fillOf(walk.counts.pages, expectedPages) },
    foot,
    footTone: late || live.state === 'notRecorded' ? 'warn' : 'default',
  };
}

function troubleWalkView(
  row: RolloverSeasonRow,
  walk: StandingRunRow,
  measured: MeasuredWalk | null,
  now: number,
  timeZone?: string,
): DurationView {
  const state = walkStateOf(walk, now);
  const retry = retryOf(row, walk, now);
  const expectedPages = measured?.pages ?? null;
  const then =
    retry === 'nextCheck'
      ? R.retryAt(shortWhen(retryCheckAt(walk, now), now, timeZone))
      : R.WAITS_FOR_JULY;
  return {
    kick: state === 'failed' ? R.FAILED : R.STOPPED,
    kickTone: 'warn',
    main: tookWords((walk.finishedAt ?? walk.progressAt ?? walk.startedAt) - walk.startedAt),
    right: walk.counts.pages === null ? null : R.pageOf(walk.counts.pages, expectedPages),
    bar: { kind: 'part', fill: fillOf(walk.counts.pages, expectedPages) ?? 0 },
    foot: `${R.gotTo(walk.counts.pages, walk.counts.dormant)} · ${then}`,
    footTone: 'warn',
  };
}

/**
 * The standing row's middle at `now`: this July's walk live, or its trouble (failed or stopped: how
 * far it got, and whether the next check starts it again or it waits for next July — amber until the
 * next July's walk exists); else a dry run into the coming July, live; else the expected run from the
 * last measure (`lastMeasured`: either walk measures the other), with a newer dry run's failure in its
 * foot, amber.
 */
export function standingDurationOf(
  seasons: RolloverSeasonsRead,
  now: number,
  timeZone?: string,
): DurationView {
  const { current, next } = rolloverCountdown(now);
  const thisRow = rowOf(seasons, current);
  const july = thisRow?.standing ?? null;
  const dry = rowOf(seasons, next)?.dryRun ?? null;
  const measured = seasons.lastMeasured;
  const dryGoing = dry !== null && walkStateOf(dry, now) === 'going';
  if (july !== null && thisRow !== null) {
    const state = walkStateOf(july, now);
    if (state === 'going') return liveWalkView(july, measured, now, timeZone);
    // A dry run pressed after the window shows live over this July's trouble (the tile, the list and
    // the season's detail keep saying it failed); inside the window none can start.
    if ((state === 'failed' || state === 'stopped') && !dryGoing) {
      return troubleWalkView(thisRow, july, measured, now, timeZone);
    }
  }
  if (dry !== null && dryGoing) return liveWalkView(dry, measured, now, timeZone);
  const base = expectedView(measured, timeZone);
  if (dry !== null && (measured === null || dry.startedAt > measured.finishedAt)) {
    const state = walkStateOf(dry, now);
    if (state === 'failed')
      return { ...base, foot: R.dryFailed(dry.counts.pages), footTone: 'warn' };
    if (state === 'stopped') return { ...base, foot: R.DRY_STOPPED, footTone: 'warn' };
  }
  return base;
}

/** The newest pass that computed whole, and its season (`null` when none has). */
function newestComputed(seasons: RolloverSeasonsRead) {
  for (const s of seasons.seasons) {
    if (s.pass !== null && s.pass.computedAt !== null) {
      return { season: s.season, pass: s.pass, computedAt: s.pass.computedAt };
    }
  }
  return null;
}

/**
 * The recurrence row's middle at `now`: this season's pass computing (live, quiet amber, or stopped
 * amber — *Resume the pass* is W-B's, in the action cell), else the newest pass that computed whole
 * (how long it took, and where its decisions stand on Corpus), else *Never run whole* — never a
 * duration it can't know.
 */
export function recurrenceDurationOf(
  seasons: RolloverSeasonsRead,
  now: number,
  timeZone?: string,
): DurationView {
  const { current } = rolloverCountdown(now);
  const pass = rowOf(seasons, current)?.pass ?? null;
  if (pass !== null && pass.state === 'computing') {
    const state = passRunStateOf(pass, now);
    const steps = pass.run?.steps ?? null;
    if (state === 'stopped') {
      return {
        kick: R.STOPPED_PASS,
        kickTone: 'warn',
        main: R.afterSteps(steps),
        right: null,
        bar: { kind: 'part', fill: 0 },
        foot: R.STOPPED_FOOT,
        footTone: 'warn',
      };
    }
    const quiet = state === 'quiet';
    const progressAt = pass.run?.progressAt ?? now;
    return {
      kick: R.COMPUTING,
      kickTone: quiet ? 'warn' : 'live',
      main: tookWords(now - pass.startedAt),
      right: R.stepsSoFar(steps),
      bar: { kind: 'live', fill: null },
      foot: quiet ? R.quietFor(quietWords(Math.max(0, now - progressAt))) : R.PATTERNS_LAND,
      footTone: quiet ? 'warn' : 'default',
    };
  }
  const done = newestComputed(seasons);
  if (done === null) {
    return {
      kick: R.EXPECTED,
      kickTone: 'default',
      main: R.NEVER_WHOLE,
      right: null,
      bar: { kind: 'none' },
      foot: R.NEVER_WHOLE_FOOT,
      footTone: 'default',
    };
  }
  const day = eventDayShort(done.computedAt, timeZone);
  const p = done.pass;
  const ended = p.state === 'ended' && (p.endedOpen ?? 0) > 0;
  return {
    kick: R.TOOK,
    kickTone: 'default',
    main: tookWords(done.computedAt - p.startedAt),
    right: R.into(seasonSpan(done.season)),
    bar: { kind: 'full' },
    foot: ended
      ? R.endedUndecided(p.endedOpen ?? 0)
      : p.state === 'open'
        ? R.computedWaiting(day, Math.max(0, p.total - p.decided))
        : R.computedDone(day, p.decided),
    footTone: ended ? 'warn' : 'default',
  };
}

// ── A job row ──────────────────────────────────────────────────────────────────────────────────

export type CheckedView = { text: string; tone: CronTone };

/**
 * A row's *checked* cell from Health's summary: a red or amber verdict in its own word and tone (the
 * one red the page may draw); else the cron's last tick in the viewer's clock; *Not checked yet*.
 */
export function checkedOf(cron: HealthCronView, now: number, timeZone?: string): CheckedView {
  const reading = readingOf(cron, now);
  if (reading.tone === 'bad' || reading.tone === 'warn') {
    return { text: HEALTH_WORD_TITLE[reading.state], tone: reading.tone };
  }
  const tick = lastTickOf(cron);
  return tick === null
    ? { text: R.NOT_CHECKED, tone: 'hollow' }
    : { text: R.checked(shortWhen(tick, now, timeZone)), tone: 'quiet' };
}

export type JobRowView = {
  key: JobKey;
  title: string;
  sub: string;
  /** The row's square: live, amber trouble, else Health's verdict's tone. */
  tone: CronTone;
  countdown: CountdownView;
  /** `undefined` while `seasons` loads; `null` when it failed (its toast said so). */
  duration: DurationView | null | undefined;
  /** `undefined` while the summary isn't in; `null` when it carries no such cron. */
  checked: CheckedView | null | undefined;
};

export function jobRowOf(
  key: JobKey,
  inputs: {
    seasons: RolloverSeasonsRead | null | undefined;
    cron: HealthCronView | null | undefined;
    now: number;
    timeZone?: string;
  },
): JobRowView {
  const { seasons, cron, now, timeZone } = inputs;
  const duration =
    seasons == null
      ? seasons
      : key === 'standing'
        ? standingDurationOf(seasons, now, timeZone)
        : recurrenceDurationOf(seasons, now, timeZone);
  const checked = cron == null ? cron : checkedOf(cron, now, timeZone);
  const trouble =
    duration != null && (duration.kickTone === 'warn' || duration.footTone === 'warn');
  const tone: CronTone =
    checked?.tone === 'bad'
      ? 'bad'
      : trouble || checked?.tone === 'warn'
        ? 'warn'
        : duration?.kickTone === 'live'
          ? 'live'
          : cron == null
            ? 'hollow'
            : 'quiet';
  return {
    key,
    title: R.JOB_TITLE[key],
    sub: R.JOB_SUB[key],
    tone,
    countdown: countdownOf(key, now),
    duration,
    checked,
  };
}

// ── The head's tiles ───────────────────────────────────────────────────────────────────────────

export type HeadTile = {
  key: 'checks' | 'july' | 'advisories';
  label: string;
  value: string;
  unit?: string;
  sub?: string;
  tone?: 'default' | 'warn' | 'bad' | 'dim';
  loading?: boolean;
  chars?: number;
};

/** A job's word for the season's July at `now` (the *This July* tile). */
export function julyWordOf(key: JobKey, row: RolloverSeasonRow | null, now: number): R.JulyWord {
  const inWindow = windowOf(key, now).inWindow;
  if (key === 'standing') {
    const walk = row?.standing ?? null;
    if (walk === null) return inWindow ? 'notYet' : 'notRun';
    const s = walkStateOf(walk, now);
    return s === 'going' ? 'running' : s;
  }
  const pass = row?.pass ?? null;
  if (pass === null) return inWindow ? 'notYet' : 'notRun';
  if (pass.state !== 'computing') return 'done';
  return passRunStateOf(pass, now) === 'stopped' ? 'stopped' : 'running';
}

const JULY_RANK: Record<R.JulyWord, number> = {
  failed: 5,
  stopped: 4,
  running: 3,
  notYet: 2,
  notRun: 1,
  done: 0,
};

/**
 * The head's three tiles: *Today's checks* (how many of the two crons ticked today, the UTC day; a
 * Health verdict's trouble in its words; *Won't act until July* outside the windows), *This July* (or
 * *Last July*: each job's word, the worse one large; amber for failed or stopped), and *Hazard
 * advisories* (core's switch: off until two rollovers have been read). A tile whose read isn't in
 * holds its box; one that failed shows a dash (its toast said so), never a zero.
 */
export function headTilesOf(inputs: {
  seasons: RolloverSeasonsRead | null | undefined;
  crons: readonly HealthCronView[] | null | undefined;
  now: number;
}): HeadTile[] {
  const { seasons, crons, now } = inputs;
  const standing = standingWindow(now);
  const windowWords = standing.inWindow
    ? R.actingDay(Math.floor((now - standing.windowStartMs) / DAY) + 1)
    : R.WONT_ACT;

  let checks: HeadTile;
  if (crons == null) {
    checks = {
      key: 'checks',
      label: R.TILE_CHECKS,
      value: crons === null ? R.UNKNOWN : '',
      ...(crons === null ? { tone: 'dim' as const } : { loading: true, chars: 1 }),
    };
  } else {
    const today = Math.floor(now / DAY) * DAY;
    const ticked = crons.filter((c) => (lastTickOf(c) ?? -1) >= today).length;
    const readings = crons.map((c) => readingOf(c, now));
    const red = readings.find((r) => r.tone === 'bad');
    const amber = readings.find((r) => r.tone === 'warn');
    const worst = red ?? amber;
    checks = {
      key: 'checks',
      label: R.TILE_CHECKS,
      value: fig(ticked),
      unit: R.ofChecks(2),
      sub: worst === undefined ? windowWords : `${HEALTH_WORD_TITLE[worst.state]} · ${windowWords}`,
      ...(red !== undefined ? { tone: 'bad' as const } : amber !== undefined && { tone: 'warn' }),
    };
  }

  const { current } = rolloverCountdown(now);
  const julyLabel = now - seasonStartMs(current) < 31 * DAY ? R.TILE_THIS_JULY : R.TILE_LAST_JULY;
  let july: HeadTile;
  if (seasons == null) {
    july = {
      key: 'july',
      label: julyLabel,
      value: seasons === null ? R.UNKNOWN : '',
      ...(seasons === null ? { tone: 'dim' as const } : { loading: true, chars: 7 }),
    };
  } else {
    const row = rowOf(seasons, current);
    const s = julyWordOf('standing', row, now);
    const r = julyWordOf('recurrence', row, now);
    const worse = JULY_RANK[s] >= JULY_RANK[r] ? s : r;
    july = {
      key: 'july',
      label: julyLabel,
      value: R.JULY_WORD[worse],
      sub: R.julySub(s, r),
      ...(worse === 'failed' || worse === 'stopped'
        ? { tone: 'warn' as const }
        : worse === 'notYet' || worse === 'notRun'
          ? { tone: 'dim' as const }
          : {}),
    };
  }

  const advisories: HeadTile = {
    key: 'advisories',
    label: R.TILE_ADVISORIES,
    value: RECURRENCE_ADVISORIES_PUBLIC ? R.ADVISORIES_ON : R.ADVISORIES_OFF,
    sub: RECURRENCE_ADVISORIES_PUBLIC ? R.ADVISORIES_ON_SUB : R.ADVISORIES_OFF_SUB,
    ...(!RECURRENCE_ADVISORIES_PUBLIC && { tone: 'dim' as const }),
  };
  return [checks, july, advisories];
}

// ── The list ───────────────────────────────────────────────────────────────────────────────────

export type ChipTone = 'live' | 'lit' | 'default' | 'dim' | 'warn';
export type ChipView = { text: string; tone: ChipTone };
export type SubPart = { text: string; tone?: 'warn' };

export type ListRowView = {
  id: string;
  section: 'now' | 'next' | 'past' | 'byHand';
  selection: RolloversSelection;
  title: string;
  chips: ChipView[];
  sub: SubPart[];
  meta: string;
};

export const seasonRowId = (season: number) => `season:${season}`;
export const walkRowId = (runId: string) => `walk:${runId}`;

/** What a row id selects. */
export function selectionOfRow(id: string): RolloversSelection {
  if (id.startsWith('walk:')) return { kind: 'walk', runId: id.slice('walk:'.length) };
  return { kind: 'season', season: Number(id.slice('season:'.length)) };
}

/** The row a selection lights. */
export const rowIdOf = (selection: RolloversSelection) =>
  selection.kind === 'walk' ? walkRowId(selection.runId) : seasonRowId(selection.season);

/**
 * Whether the current season belongs under *This July* at `now`: inside the standing window, or while
 * its July walk is still going or its pass is computing. Otherwise it is the first of *Past*.
 */
export function inThisJuly(row: RolloverSeasonRow | null, now: number): boolean {
  if (standingWindow(now).inWindow) return true;
  if (row === null) return false;
  if (row.standing !== null && walkStateOf(row.standing, now) === 'going') return true;
  return row.pass !== null && row.pass.state === 'computing' && !passStopped(row.pass, now);
}

/** The season the list's first row is, and the page's default selection. */
export function firstSeasonOf(seasons: RolloverSeasonsRead | null | undefined, now: number) {
  const { current, next } = rolloverCountdown(now);
  const row = seasons == null ? null : rowOf(seasons, current);
  return inThisJuly(row, now) ? current : next;
}

/**
 * A season's standing: the chip, and each job's part of the sub-line. A job with no record in a season
 * already begun counts too — *Not yet* inside its window, *Not run* after — so a season where one job
 * ran and the other never did never reads *Done*.
 */
export type SeasonStatus =
  | 'running'
  | 'failed'
  | 'stopped'
  | 'ended'
  | 'notYet'
  | 'notRun'
  | 'done';

function seasonParts(row: RolloverSeasonRow, now: number) {
  const parts: SubPart[] = [];
  const states: SeasonStatus[] = [];
  const walk = row.standing;
  if (walk !== null) {
    const s = walkStateOf(walk, now);
    if (s === 'going') {
      parts.push({ text: R.onPage(walk.counts.pages) });
      states.push('running');
    } else if (s === 'done') {
      parts.push({ text: R.wentDormant(walk.counts.dormant ?? 0) });
      states.push('done');
    } else if (s === 'failed') {
      parts.push({
        text: R.failedOnPage(walk.counts.pages, retryOf(row, walk, now)),
        tone: 'warn',
      });
      states.push('failed');
    } else {
      parts.push({ text: R.stoppedOnPage(walk.counts.pages), tone: 'warn' });
      states.push('stopped');
    }
  }
  const pass = row.pass;
  if (pass !== null) {
    if (pass.state === 'computing') {
      const s = passRunStateOf(pass, now);
      if (s === 'stopped') {
        parts.push({ text: R.PASS_STOPPED, tone: 'warn' });
        states.push('stopped');
      } else {
        parts.push({ text: R.PASS_COMPUTING });
        states.push('running');
      }
    } else if (pass.state === 'open') {
      parts.push({ text: R.passWaiting(Math.max(0, pass.total - pass.decided)) });
      states.push('done');
    } else if (pass.state === 'done') {
      parts.push({ text: R.PASS_DONE });
      states.push('done');
    } else if ((pass.endedOpen ?? 0) > 0) {
      parts.push({ text: R.passEnded(pass.endedOpen ?? 0), tone: 'warn' });
      states.push('ended');
    } else {
      parts.push({ text: R.PASS_DONE });
      states.push('done');
    }
    if (pass.run?.trigger === 'manual') parts.push({ text: R.PASS_BY_HAND });
  }
  // Trouble first, as the head's tile ranks it: a failed walk beside a computing pass is Failed.
  // A job with no record in a season already begun: not yet inside its window, not run after.
  const begun = now >= seasonStartMs(row.season);
  const thisSeason = row.season === rolloverCountdown(now).current;
  if (begun && walk === null) {
    states.push(thisSeason && standingWindow(now).inWindow ? 'notYet' : 'notRun');
  }
  if (begun && pass === null) {
    states.push(thisSeason && recurrenceWindow(now).inWindow ? 'notYet' : 'notRun');
  }
  const order: SeasonStatus[] = [
    'failed',
    'stopped',
    'running',
    'ended',
    'notYet',
    'notRun',
    'done',
  ];
  const status = order.find((s) => states.includes(s)) ?? (begun ? 'notRun' : 'notYet');
  return { parts, status, byHand: pass?.run?.trigger === 'manual' };
}

/** A season's status at `now` (its chip and its detail's badge). */
export const seasonStatusOf = (row: RolloverSeasonRow, now: number): SeasonStatus =>
  seasonParts(row, now).status;

const STATUS_CHIP: Record<SeasonStatus, ChipView> = {
  running: { text: R.CHIP.running, tone: 'live' },
  failed: { text: R.CHIP.failed, tone: 'warn' },
  stopped: { text: R.CHIP.stopped, tone: 'warn' },
  ended: { text: R.CHIP.ended, tone: 'warn' },
  done: { text: R.CHIP.done, tone: 'default' },
  notYet: { text: R.CHIP.notYet, tone: 'dim' },
  notRun: { text: R.CHIP.notRun, tone: 'dim' },
};

/** The coming July's row: a preview from its newest dry run. */
function nextRowOf(row: RolloverSeasonRow, now: number): ListRowView {
  const dry = row.dryRun;
  const date = utcDay(seasonStartMs(row.season));
  const sub: SubPart[] = [{ text: date }];
  if (dry === null) sub.push({ text: R.NO_DRY_RUN });
  else {
    const s = walkStateOf(dry, now);
    if (s === 'going') sub.push({ text: R.dryOnPage(dry.counts.pages) });
    else if (s === 'done') sub.push({ text: R.goingDormant(dry.counts.dormant ?? 0) });
    else if (s === 'failed') sub.push({ text: R.dryFailed(dry.counts.pages), tone: 'warn' });
    else sub.push({ text: R.DRY_STOPPED, tone: 'warn' });
  }
  const days = Math.floor(seasonStartMs(row.season) / DAY) - Math.floor(now / DAY);
  return {
    id: seasonRowId(row.season),
    section: 'next',
    selection: { kind: 'season', season: row.season },
    title: R.into(seasonSpan(row.season)),
    chips: [
      dry !== null && walkStateOf(dry, now) === 'going'
        ? { text: R.CHIP.running, tone: 'live' }
        : { text: R.CHIP.preview, tone: 'lit' },
    ],
    sub,
    meta: R.daysAway(Math.max(0, days)),
  };
}

function seasonRowOf(row: RolloverSeasonRow, section: 'now' | 'past', now: number): ListRowView {
  const { parts, status, byHand } = seasonParts(row, now);
  return {
    id: seasonRowId(row.season),
    section,
    selection: { kind: 'season', season: row.season },
    title: R.into(seasonSpan(row.season)),
    chips: [
      STATUS_CHIP[status],
      ...(byHand ? [{ text: R.CHIP.byHand, tone: 'default' as const }] : []),
    ],
    // Inside July's window before the first check: not started yet, never *didn't run*.
    sub:
      parts.length === 0
        ? [{ text: status === 'notYet' ? R.NOT_STARTED_YET : R.NEITHER_RAN }]
        : parts,
    meta: R.julyOf(row.season),
  };
}

function dryRowOf(
  row: RolloverSeasonRow,
  dry: StandingRunRow,
  now: number,
  timeZone?: string,
): ListRowView {
  const s = walkStateOf(dry, now);
  const sub: SubPart[] = [{ text: R.into(seasonSpan(row.season)) }];
  if (s === 'going') sub.push({ text: R.onPage(dry.counts.pages) });
  else if (s === 'done') {
    sub.push({ text: R.wouldGoDormant(dry.counts.dormant ?? 0, dry.counts.retained) });
  } else sub.push({ text: R.stoppedAt(dry.counts.pages), tone: 'warn' });
  return {
    id: walkRowId(dry.runId),
    section: 'byHand',
    selection: { kind: 'walk', runId: dry.runId },
    title: R.DRY_RUN_TITLE,
    chips: [
      { text: R.CHIP.dryRun, tone: 'default' },
      ...(s === 'going'
        ? [{ text: R.CHIP.running, tone: 'live' as const }]
        : s === 'failed' || s === 'stopped'
          ? [{ text: s === 'failed' ? R.CHIP.failed : R.CHIP.stopped, tone: 'warn' as const }]
          : []),
    ],
    sub,
    meta: eventDayShort(dry.startedAt, timeZone),
  };
}

type Seed = RolloverSeasonsRead['seeds'][number];

/** A seed's tallies on its list row: what it made dormant and read, in that order; never a raw name. */
export function seedCountsWords(seed: Seed): string {
  const words = R.SEED_LIST_COUNTS.flatMap((name) => {
    const count = seed.counts.find((c) => c.name === name);
    return count === undefined ? [] : [R.SEED_COUNTS[name]?.phrase(fig(count.value)) ?? ''];
  });
  return words.length === 0 ? R.NO_COUNTS : words.join(' · ');
}

function seedRowOf(seed: Seed, timeZone?: string): ListRowView {
  const status =
    seed.status === 'running'
      ? { text: R.CHIP.running, tone: 'live' as const }
      : seed.status === 'failed'
        ? { text: R.CHIP.failed, tone: 'warn' as const }
        : seed.applied === false
          ? { text: R.CHIP.dry, tone: 'dim' as const }
          : { text: R.CHIP.applied, tone: 'default' as const };
  return {
    id: walkRowId(seed.runId),
    section: 'byHand',
    selection: { kind: 'walk', runId: seed.runId },
    title: R.SEED_TITLE,
    chips: [{ text: R.CHIP.seed, tone: 'default' }, status],
    sub: [{ text: seedCountsWords(seed) }],
    meta: eventDayShort(seed.startedAt, timeZone),
  };
}

/**
 * **The *By season* list** at `now`, its sections in order: *This July* (the current season, while
 * its window is open or its walk or pass is going), *Next* (the coming July's preview), *Past* (the
 * current season otherwise, and every earlier one the read holds that has a record), *By hand* (the
 * dry runs on their seasons and the standing seeds, newest first). No per-lake recomputes: they stay
 * on the Body console and Corpus.
 */
export function listRowsOf(
  seasons: RolloverSeasonsRead,
  now: number,
  timeZone?: string,
): ListRowView[] {
  const { current, next } = rolloverCountdown(now);
  const rows: ListRowView[] = [];
  const thisRow = rowOf(seasons, current);
  const nowRow = inThisJuly(thisRow, now);
  if (nowRow && thisRow !== null) rows.push(seasonRowOf(thisRow, 'now', now));
  const nextRow = rowOf(seasons, next);
  if (nextRow !== null) rows.push(nextRowOf(nextRow, now));
  for (const s of seasons.seasons) {
    if (s.season > current || (s.season === current && nowRow)) continue;
    const held = s.pass !== null || s.standing !== null;
    if (s.season === current || held) rows.push(seasonRowOf(s, 'past', now));
  }
  const byHand: { at: number; row: ListRowView }[] = [];
  for (const s of seasons.seasons) {
    if (s.dryRun !== null)
      byHand.push({ at: s.dryRun.startedAt, row: dryRowOf(s, s.dryRun, now, timeZone) });
  }
  for (const seed of seasons.seeds)
    byHand.push({ at: seed.startedAt, row: seedRowOf(seed, timeZone) });
  byHand.sort((a, b) => b.at - a.at);
  rows.push(...byHand.map((b) => b.row));
  return rows;
}

// ── The detail's head ──────────────────────────────────────────────────────────────────────────

export type DetailHeadView = {
  title: string;
  date: string;
  badge: ChipView | null;
};

/** The selected *By hand* walk, if the read holds it: a dry run on its season. */
export function selectedWalkOf(
  seasons: RolloverSeasonsRead | null | undefined,
  selection: RolloversSelection,
): { row: RolloverSeasonRow; walk: StandingRunRow } | null {
  if (seasons == null || selection.kind !== 'walk') return null;
  for (const s of seasons.seasons) {
    if (s.dryRun !== null && s.dryRun.runId === selection.runId) return { row: s, walk: s.dryRun };
  }
  return null;
}

/** What the season's detail is handed for a selection, once `seasons` has answered (`null` before). */
export type DetailInputView = {
  /** The season's row; for a *By hand* dry run, its season's row (*Use counts from*). */
  row: RolloverSeasonRow | null;
  /** The selected *By hand* dry run. */
  walk: StandingRunRow | null;
  /** The selected standing seed. */
  seed: RolloverSeasonsRead['seeds'][number] | null;
};
export function detailInputOf(
  seasons: RolloverSeasonsRead | null | undefined,
  selection: RolloversSelection,
): DetailInputView | null {
  if (seasons == null) return null;
  if (selection.kind === 'season') {
    return { row: rowOf(seasons, selection.season), walk: null, seed: null };
  }
  const dry = selectedWalkOf(seasons, selection);
  return {
    row: dry?.row ?? null,
    walk: dry?.walk ?? null,
    seed: seasons.seeds.find((s) => s.runId === selection.runId) ?? null,
  };
}

/** The selected season's row, if the read holds it. */
export function selectedRowOf(
  seasons: RolloverSeasonsRead | null | undefined,
  selection: RolloversSelection,
): RolloverSeasonRow | null {
  if (seasons == null || selection.kind !== 'season') return null;
  return rowOf(seasons, selection.season);
}

function walkBadge(walk: StandingRunRow, now: number, dry: boolean): ChipView {
  const s = walkStateOf(walk, now);
  if (s === 'going') {
    return {
      text: dry ? R.dryRunningPage(walk.counts.pages) : R.runningPage(walk.counts.pages),
      tone: 'live',
    };
  }
  if (s === 'failed') return { text: R.BADGE.failed, tone: 'warn' };
  if (s === 'stopped') return { text: R.BADGE.stopped, tone: 'warn' };
  return { text: R.BADGE.done, tone: 'default' };
}

/**
 * The detail's head: the season (*Into 2027–28 · 1 Jul 2027*) or the walk (*Dry run · by hand · 14 Oct
 * 2026*), and its badge — *Preview* for the coming July (or its dry run, live), *Running · page 118*,
 * *Done*, *Not run*, amber *Failed*, *Stopped* or *Ended*. `seasons` not in: no badge.
 */
export function detailHeadOf(
  seasons: RolloverSeasonsRead | null | undefined,
  selection: RolloversSelection,
  now: number,
  timeZone?: string,
): DetailHeadView {
  if (selection.kind === 'season') {
    const title = R.into(seasonSpan(selection.season));
    const date = utcDay(seasonStartMs(selection.season));
    const row = selectedRowOf(seasons, selection);
    if (row === null) return { title, date, badge: null };
    const { next } = rolloverCountdown(now);
    if (row.season >= next) {
      const dry = row.dryRun;
      return {
        title,
        date,
        badge:
          dry !== null && walkStateOf(dry, now) === 'going'
            ? walkBadge(dry, now, true)
            : { text: R.BADGE.preview, tone: 'dim' },
      };
    }
    const status = seasonStatusOf(row, now);
    const walk = row.standing;
    if (status === 'running' && walk !== null && walkStateOf(walk, now) === 'going') {
      return { title, date, badge: walkBadge(walk, now, false) };
    }
    const BADGES: Record<SeasonStatus, ChipView> = {
      running: { text: R.CHIP.running, tone: 'live' },
      failed: { text: R.BADGE.failed, tone: 'warn' },
      stopped: { text: R.BADGE.stopped, tone: 'warn' },
      ended: { text: R.BADGE.ended, tone: 'warn' },
      done: { text: R.BADGE.done, tone: 'default' },
      notYet: { text: R.BADGE.notYet, tone: 'dim' },
      notRun: { text: R.BADGE.notRun, tone: 'dim' },
    };
    return { title, date, badge: BADGES[status] };
  }
  const dry = selectedWalkOf(seasons, selection);
  if (dry !== null) {
    return {
      title: R.DRY_RUN_TITLE,
      date: eventDay(dry.walk.startedAt, timeZone),
      badge: walkBadge(dry.walk, now, false),
    };
  }
  const seed = seasons?.seeds.find((s) => s.runId === selection.runId);
  if (seed !== undefined) {
    const row = seedRowOf(seed, timeZone);
    return {
      title: R.SEED_TITLE,
      date: eventDay(seed.startedAt, timeZone),
      badge: row.chips[1] ?? null,
    };
  }
  return { title: R.BY_HAND_TITLE, date: '', badge: null };
}

// ── The drawer ─────────────────────────────────────────────────────────────────────────────────

/** The strip's range: 35 days (a quiet check writes no run, so the strip is where checks show). */
export const stripRangeOf = (_job: string, now: number) => ({
  from: now - R.STRIP_DAYS * DAY,
  label: R.stripLabel(R.STRIP_DAYS),
});
