import {
  type CorpusTaskLane,
  PASS_LANES,
  type PassLane,
  RECURRENCE_WINDOW_SEASONS,
} from '@skating/core';

import { dayMonth } from '../../shell/consoleTime';
import type { CorpusPassView } from '../corpusTypes';
import { PASS_WORDS as W } from './passWords';

/**
 * **The season's pass → what the console draws of it** (B01-7d), pure: the sidebar group's shape and
 * words, the Overview row's value, tone and place, and whether the status bar names it. Every answer
 * comes from `lanes`' pass (`passVisibility`'s states and facts, GR38); a pass not read, or not
 * served yet (`null`), is no group at all — the lanes still resolve by URL (GR48).
 */

/** How the sidebar draws the pass group. */
export type PassGroupView =
  /** No group: its lanes are left out of the sidebar (a pass not read, or `hidden`). */
  | { kind: 'hidden' }
  /**
   * The bracketed card, first in the sidebar, its meter and line at its foot: `meter` is `null`
   * while nothing is filed to count (not measured, never a zero); `alarm` the red line.
   */
  | {
      kind: 'dressed';
      state: Extract<CorpusPassView, { show: 'dressed' }>['state'];
      line: string;
      meter: { value: number; max: number } | null;
      alarm: boolean;
      /** Whether the pass's queues have counts yet (`open`: filed; before, no count is drawn). */
      counted: boolean;
    }
  /** One plain line at the sidebar's foot: the short word beside the kicker, the long form apart. */
  | {
      kind: 'collapsed';
      state: Extract<CorpusPassView, { show: 'collapsed' }>['state'];
      summary: string;
      long: string;
    };

/** The dressed card's line, per state (GR38's words). */
function dressedLine(view: Extract<CorpusPassView, { show: 'dressed' }>): string {
  switch (view.state) {
    case 'startsThisWeek':
      return W.startsThisWeek;
    case 'notStarted':
      return W.notStarted;
    case 'computing':
      return W.computing;
    case 'notComputed':
      return W.notComputed;
    case 'open':
      return W.decided(view.decided, view.total);
  }
}

/** The collapsed line's two forms (FQ5 (c)): the short beside the kicker, the long everywhere else. */
function collapsedWords(
  view: Extract<CorpusPassView, { show: 'collapsed' }>,
  timeZone: string | undefined,
): { summary: string; long: string } {
  switch (view.state) {
    case 'done': {
      const date = dayMonth(view.at, timeZone);
      return { summary: W.doneShort(date), long: W.doneLong(date) };
    }
    case 'nothingToDecide':
      return { summary: W.nothingShort, long: W.nothingLong };
    case 'ended':
      return { summary: W.endedShort, long: W.endedLong(view.open) };
  }
}

/** The pass as the sidebar draws it; `null` (not served, not read) is no group. */
export function passGroupView(
  pass: CorpusPassView | null | undefined,
  timeZone?: string,
): PassGroupView {
  if (pass === null || pass === undefined || pass.show === 'hidden') return { kind: 'hidden' };
  if (pass.show === 'collapsed') {
    return { kind: 'collapsed', state: pass.state, ...collapsedWords(pass, timeZone) };
  }
  const counted = pass.state === 'open';
  return {
    kind: 'dressed',
    state: pass.state,
    line: dressedLine(pass),
    // Fork 9: the meter counts the pass's tasks — two or more winters, and last winter's pins.
    meter: counted ? { value: pass.decided, max: pass.total } : null,
    alarm: pass.alarm,
    counted,
  };
}

/** The Overview row's value: the dressed line, or the collapsed line's long form. */
export function passRowValue(group: PassGroupView): string | null {
  switch (group.kind) {
    case 'hidden':
      return null;
    case 'dressed':
      return group.line;
    case 'collapsed':
      return group.long;
  }
}

/** The Overview row's tone: red where a run didn't finish, amber while the pass waits on a person. */
export function passRowTone(group: PassGroupView): 'bad' | 'warn' | 'default' {
  if (group.kind !== 'dressed') return 'default';
  if (group.alarm) return 'bad';
  return group.state === 'open' ? 'warn' : 'default';
}

/**
 * The tab a pass lane opens on from the collapsed group (fork 11, D302 amended): its decisions —
 * Recurrence's and Promotion candidates' *Promoted* — where a decision can be read and undone;
 * Known features its default.
 */
export const PASS_DECIDED_TAB: Readonly<Record<PassLane, 'promoted' | null>> = {
  recurrence: 'promoted',
  promotion: 'promoted',
  knownFeatures: null,
};

/**
 * **Where the pass's Overview row goes**: while it waits on a person, its first lane with an open task
 * (Recurrence, else Promotion candidates, else Recurrence); once done or ended, the collapsed group's
 * first lane on its decided tab (D302, amended) — never Standing.
 */
export function passRowPlace(
  group: PassGroupView,
  open: Readonly<Record<'recurrence' | 'promotion', number>>,
): { lane: PassLane; tab: 'promoted' | null } {
  if (group.kind === 'collapsed') return { lane: 'recurrence', tab: PASS_DECIDED_TAB.recurrence };
  const lane =
    PASS_LANES.find((l): l is 'recurrence' | 'promotion' => l !== 'knownFeatures' && open[l] > 0) ??
    'recurrence';
  return { lane, tab: null };
}

/**
 * **A pass lane's kicker** (boards 4.8, 4.9): Recurrence's window and the run's date (*The last 4
 * winters · Computed 2 Jul*), Promotion candidates' winter (*From winter 2025–26*) — `null` for any
 * other lane, or before a pass is read, when the frame's count stands.
 */
export function passLaneKicker(
  lane: CorpusTaskLane,
  pass: CorpusPassView | null | undefined,
  timeZone?: string,
): string | null {
  if (pass === null || pass === undefined || pass.show === 'hidden') return null;
  if (lane === 'recurrence') {
    const at = pass.computedAt;
    return W.recurrenceKicker(
      RECURRENCE_WINDOW_SEASONS,
      at === null ? null : dayMonth(at, timeZone),
    );
  }
  if (lane === 'promotion') return W.promotionKicker(pass.season);
  return null;
}

/** The first of October of the pass's season, UTC (the season's own rule): the status bar's floor. */
export function notDoneFrom(season: number): number {
  return Date.UTC(season, 9, 1);
}

/**
 * Whether the status bar names the pass (*Pre-Season Pass not done*): the pass still waits on a
 * person — dressed, in any state — from 1 October of its season (the ice watch's default floor).
 */
export function passOverdue(pass: CorpusPassView | null | undefined, now: number): boolean {
  if (pass === null || pass === undefined || pass.show !== 'dressed') return false;
  return now >= notDoneFrom(pass.season);
}
