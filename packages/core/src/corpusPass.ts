/**
 * **The Pre-Season Pass's pure rules** (B01-7d): the yearly window the rollover runs in, and what the
 * sidebar shows of a season's pass. One rule each, here, so the cron and the console can never
 * disagree about either.
 *
 * **Everything is UTC**, as the season is (`season.ts`: 1 July 00:00 UTC, 8 pm Eastern on 30 June).
 * Nothing here reads the machine's clock or its time zone: every answer is a function of an instant
 * (epoch ms) and the facts handed in, so a test pinned to an instant gets the same answer under any
 * `TZ` (the suite runs under three).
 *
 * What a pass is *about* stays in its register: the meter counts decisions, never conditions. A pass
 * that is done, or that has nothing to decide, says nothing about any lake or any winter (D3).
 */

import type { PassTaskKind } from './corpusTasks';
import type { ChainLiveness } from './cronChain';
import { type Season, seasonOf, seasonStartMs } from './season';

const DAY_MS = 86_400_000;

/**
 * How many days the rollover window lasts: 1–7 July UTC. A week, so a run that fails on a day is
 * tried again by the next day's tick, and the July cron (an interval at the deploy's phase, once a
 * day) lands exactly seven ticks inside it whatever its phase.
 */
export const ROLLOVER_WINDOW_DAYS = 7;

/**
 * The window an instant falls in: its season (`seasonOf`), whether the instant is inside that
 * season's rollover window, and the window's end (exclusive: 8 July 00:00 UTC).
 */
export type RolloverWindow = { season: Season; inWindow: boolean; windowEndMs: number };

/**
 * **The one window rule** (GR33): the season of `now`, and whether `now` is in 1–7 July UTC of it —
 * `[seasonStartMs(season), seasonStartMs(season) + 7 days)`. Every season starts its window, so
 * there is no "before the window" inside a season. The rollover's tick and `passVisibility` both ask
 * this, so the group and the cron agree at every instant, the boundary milliseconds included.
 */
export function rolloverWindow(now: number): RolloverWindow {
  const season = seasonOf(now);
  const windowEndMs = seasonStartMs(season) + ROLLOVER_WINDOW_DAYS * DAY_MS;
  return { season, inWindow: now < windowEndMs, windowEndMs };
}

/**
 * A pass's lifecycle (GR32): `computing` from the run's start until the opening's last page; then
 * `open` while any of its tasks is undecided, `done` once none is (or none was filed); `ended` when
 * the next season's pass opened over it while it was still unfinished (D328: the founder's FQ6,
 * option (a)).
 */
export const PASS_STATES = ['computing', 'open', 'done', 'ended'] as const;
export type PassState = (typeof PASS_STATES)[number];

/** What `passVisibility` reads of a pass row (`corpusPasses`). */
export interface PassFacts {
  season: Season;
  state: PassState;
  startedAt: number;
  total: number;
  decided: number;
  computedAt?: number;
  doneAt?: number;
  endedAt?: number;
  endedOpen?: number;
}

/**
 * **What the sidebar shows of the season's pass** (GR38):
 *
 * - `hidden` — the group isn't drawn;
 * - `dressed` — drawn first, as the bracketed card; `alarm` is the red edge (a run that never
 *   started after its window, or one that stopped before it opened the pass);
 * - `collapsed` — one plain line at the sidebar's foot (D302, amended): `at` is when it finished
 *   (or ended), `open` how many tasks it left undecided (0 unless `ended`).
 *
 * The states are names for the console's words (W5's), never words themselves, so the web chooses
 * how much of a collapsed line's summary fits. The founder's FQ5 (option (c), 2026-11-28): beside
 * the kicker the summary is short — a `done` line the date alone (`at`, *14 Sep*), a
 * `nothingToDecide` line *No tasks*, an `ended` line *Ended* — and the kicker is never the part
 * that gives way; the long forms (*Nothing to decide*, *Ended with 3 undecided*, from `open`) are the
 * Overview's, the expanded group's and the line's accessible name.
 */
export type PassVisibility =
  | { show: 'hidden' }
  | {
      show: 'dressed';
      state: 'startsThisWeek' | 'notStarted' | 'computing' | 'notComputed' | 'open';
      total: number;
      decided: number;
      alarm: boolean;
    }
  | {
      show: 'collapsed';
      state: 'done' | 'nothingToDecide' | 'ended';
      at: number;
      open: number;
    };

/**
 * **The season's pass, as the sidebar shows it** (GR38) — one rule over every state:
 *
 * - `pass` is **this season's** row (`rolloverWindow(now).season`), or `null` when it has none. A
 *   row of another season is read as none: the group follows the season `now` is in, and an older
 *   pass's decisions stay reachable by URL, not in the sidebar.
 * - `chain` is the liveness of the pass's run (core's `chainLiveness` over the `cronRuns` row its
 *   `runId` names), or `null` when the run went unrecorded or isn't read.
 * - `firstPassEver` is `true` when the deployment holds no pass row for any season: a fresh
 *   deployment outside a window shows nothing, rather than a red line for a pass no one could have
 *   run.
 *
 * The answers:
 *
 * | This season's pass | Answer |
 * |---|---|
 * | none, in the window | dressed `startsThisWeek` |
 * | none, the window passed, some pass exists | dressed `notStarted`, alarm |
 * | none, the window passed, no pass ever | `hidden` |
 * | `computing`, its run `stopped` or `closed` | dressed `notComputed`, alarm |
 * | `computing`, its run `running`, `quiet` or unknown | dressed `computing` |
 * | `open` | dressed `open`, its counts |
 * | `done`, nothing filed (`total` 0) | collapsed `nothingToDecide` |
 * | `done` | collapsed `done` |
 * | `ended` | collapsed `ended`, with what it left open |
 *
 * So: never `hidden` within a season once its row exists; `dressed` iff the row is neither done nor
 * ended; the alarm iff no row after the window (and some pass before) or the run can't go on. A
 * `closed` run under a `computing` row is a run that ended without opening the pass — it can't go on
 * either, so it reads as stopped. An unknown run (`null`) is never red: a recorder that failed is not
 * evidence the run did.
 */
export function passVisibility(
  pass: PassFacts | null,
  now: number,
  chain: ChainLiveness | null,
  firstPassEver: boolean,
): PassVisibility {
  const window = rolloverWindow(now);
  const mine = pass !== null && pass.season === window.season ? pass : null;
  if (mine === null) {
    if (window.inWindow) return dressed('startsThisWeek', 0, 0, false);
    if (pass === null && firstPassEver) return { show: 'hidden' };
    return dressed('notStarted', 0, 0, true);
  }
  switch (mine.state) {
    case 'computing':
      return chain === 'stopped' || chain === 'closed'
        ? dressed('notComputed', mine.total, mine.decided, true)
        : dressed('computing', mine.total, mine.decided, false);
    case 'open':
      return dressed('open', mine.total, mine.decided, false);
    case 'done':
      return {
        show: 'collapsed',
        state: mine.total === 0 ? 'nothingToDecide' : 'done',
        at: mine.doneAt ?? mine.computedAt ?? mine.startedAt,
        open: 0,
      };
    case 'ended':
      return {
        show: 'collapsed',
        state: 'ended',
        at: mine.endedAt ?? mine.startedAt,
        open: mine.endedOpen ?? Math.max(0, mine.total - mine.decided),
      };
  }
}

function dressed(
  state: Extract<PassVisibility, { show: 'dressed' }>['state'],
  total: number,
  decided: number,
  alarm: boolean,
): PassVisibility {
  return { show: 'dressed', state, total, decided, alarm };
}

// ── The pass's tasks (B01-7d seams; `passTaskState` is S8's) ───────────────────────────────────────────

/**
 * **A pass task's key** (GR35): `pattern:<season>:<recurrenceId>` or `candidate:<season>:<hazardId>`
 * — one per subject per season, so a resumed or doubled opening files nothing twice (GR34), and a
 * pattern asked again next July is a new task beside this one.
 */
export function passTaskKey(kind: PassTaskKind, season: Season, subjectId: string): string {
  return `${kind}:${season}:${subjectId}`;
}

/**
 * What `passTaskState` reads of a pass task's subject — the pattern (`hazardRecurrence`) or the pin
 * (`hazards`) as stored, and its lake — or `null` when the subject row is gone (a recompute deleted
 * the pattern; a pin erased).
 */
export type PassSubjectFacts =
  | {
      kind: 'pattern';
      /** `suppressedAt` is set. */
      suppressed: boolean;
      /** `promotedToFeatureId` is set. */
      promoted: boolean;
      /** `staleSince` is set: no recompute matches it (its *Promote* is refused, GR45). */
      stale: boolean;
      /** The pattern's lake is live (neither merged away nor removed). */
      bodyLive: boolean;
    }
  | {
      kind: 'candidate';
      /** The pin is `visible` (not hidden, withdrawn or erased). */
      visible: boolean;
      /** The pin was merged into another (`mergedIntoHazardId`). */
      mergedAway: boolean;
      /** `promotedToFeatureId` is set (by its own promotion, or its pattern's: GR37). */
      promoted: boolean;
      /** The pin's lake is live. */
      bodyLive: boolean;
    };

/** What `passTaskState` reads of the task itself: its kind, and a decision it holds of its own. */
export type PassTaskFacts = {
  kind: PassTaskKind;
  /** *Left hidden* is the task's own decision (GR35): it holds while the pin still waits. */
  leftHidden: boolean;
};

/** A pass task's state, as its subject says it should stand (GR35). */
export type PassTaskState =
  | { status: 'open' }
  | { status: 'decided'; decision: 'promoted' | 'suppressed' | 'left_hidden' }
  | { status: 'left'; because: 'gone' };

/**
 * **A pass task's state, derived from its subject** (GR35) — the one rule every writer of a pass task
 * asks, so the meter can't say *done* with work open whichever path moved the subject (the lane, the
 * old editor, an undo, the Body console), and a pass reopens by the same rule that closes it:
 *
 * 1. the subject gone (no row), or of the other kind → `left`/`gone`;
 * 2. promoted (`promotedToFeatureId`: its own promotion, or — a pin — its pattern's, GR37) →
 *    `decided`/`promoted`; a pattern suppressed → `decided`/`suppressed`. A person's decision on the
 *    record stands first: a promoted pin later hidden, or a suppressed pattern on a lake since removed,
 *    still reads as what was decided;
 * 3. the lake merged away or removed, or a pin hidden, withdrawn or merged into another →
 *    `left`/`gone` (the total falls: nothing is owed);
 * 4. a pin the task left hidden → `decided`/`left_hidden` (the task's own decision, holding while the
 *    pin waits);
 * 5. otherwise — a waiting pattern (stale or not: its *Suppress* still stands open), an undecided pin
 *    → `open`.
 *
 * A pattern's winters are not read: which tasks a pass holds is fixed at its opening (GR35), so a
 * pattern a recompute finds in fewer winters since stays its task. Nothing here says anything about
 * the ice (D3): a state is a decision about the record, or the lack of one.
 */
export function passTaskState(
  subject: PassSubjectFacts | null,
  task: PassTaskFacts,
): PassTaskState {
  if (subject === null || subject.kind !== task.kind) return { status: 'left', because: 'gone' };
  if (subject.promoted) return { status: 'decided', decision: 'promoted' };
  if (subject.kind === 'pattern' && subject.suppressed) {
    return { status: 'decided', decision: 'suppressed' };
  }
  if (!subject.bodyLive) return { status: 'left', because: 'gone' };
  if (subject.kind === 'candidate' && (!subject.visible || subject.mergedAway)) {
    return { status: 'left', because: 'gone' };
  }
  if (subject.kind === 'candidate' && task.leftHidden) {
    return { status: 'decided', decision: 'left_hidden' };
  }
  return { status: 'open' };
}
