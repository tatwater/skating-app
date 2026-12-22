/** The accident section's own small rules, pure (D501): its answers, and which day a clock means. */

import {
  type AccidentInput,
  accidentSheet,
  instantForClockAtOrBefore,
  type PostSheet,
  type ReportSheetState,
  type SheetReport,
  sheetReducer,
} from '@skating/core';
import { timeInputToMinuteOfDay, toTimeInput } from '@/lib/reportForm';
import { OPEN_BY_DEFAULT, openGaps } from './sheetModel';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** One answer given, changed, or (undefined) taken back. */
export function patchAccident(
  accident: AccidentInput,
  patch: { [K in keyof AccidentInput]?: AccidentInput[K] | undefined },
): AccidentInput {
  return Object.fromEntries(
    Object.entries({ ...accident, ...patch }).filter(([, v]) => v !== undefined),
  ) as unknown as AccidentInput;
}

/** A pick on or off a list, the empty list being no answer at all. */
export function togglePick<T>(list: readonly T[] | undefined, pick: T): T[] | undefined {
  const next = (list ?? []).includes(pick)
    ? (list ?? []).filter((x) => x !== pick)
    : [...(list ?? []), pick];
  return next.length > 0 ? next : undefined;
}

/**
 * The instant a typed clock means. With an end time, the last such clock no later than an hour after
 * it, which is as far past the end as the server takes; with none, the last one before now.
 */
export function accidentInstant(
  minuteOfDay: number,
  endMs: number | undefined,
  nowMs: number,
  timeZone: string,
): number {
  return instantForClockAtOrBefore(
    endMs !== undefined ? endMs + HOUR_MS : nowMs,
    minuteOfDay,
    timeZone,
  );
}

/**
 * The end time moved to another day under a time already given: the same clock, on the day it now
 * belongs to. `null` when it still fits where it is.
 */
export function movedWithEnd(
  at: number | undefined,
  endMs: number | undefined,
  timeZone: string,
): number | null {
  if (at === undefined || endMs === undefined) return null;
  if (at >= endMs - DAY_MS && at <= endMs + HOUR_MS) return null;
  return accidentInstant(timeInputToMinuteOfDay(toTimeInput(at, timeZone)), endMs, endMs, timeZone);
}

/** `Sat, Jan 9`: the day a typed clock landed on, since only the clock was asked for. */
export function accidentDay(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(at);
}

/** Every section folded, as the accident door opens them? Then nothing else has been answered. */
export function allFolded(sheet: ReportSheetState): boolean {
  return Object.values(sheet.collapsed).every(Boolean);
}

/**
 * The section on or off a sheet that has nothing else yet (*Which lake?*): on, it is core's accident
 * sheet, with everything else folded; off, a report starts where any report does.
 */
export function startOnAccident(sheet: ReportSheetState, on: boolean): ReportSheetState {
  if (on) {
    const { scalars, touchedScalars, collapsed } = accidentSheet(sheet.openedAtMs);
    return {
      ...sheet,
      scalars: { ...sheet.scalars, accident: scalars.accident },
      touchedScalars: { ...sheet.touchedScalars, ...touchedScalars },
      collapsed,
    };
  }
  const without = sheetReducer(sheet, { type: 'setScalar', key: 'accident', value: undefined });
  return allFolded(without) ? openGaps(without, OPEN_BY_DEFAULT) : without;
}

/** The Report to ask *You might want to wait a little* about at *Post*, or `undefined`. */
export function seriousReport(post: PostSheet): SheetReport | undefined {
  return post.reports.find((r) => r.sheet.scalars.accident?.outcome === 'serious');
}
