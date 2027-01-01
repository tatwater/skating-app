/**
 * **What a new Report on a Post starts with** (D627): how the last one's ice was seen and the day it was,
 * both there to see and to change, and nothing else. Someone looking at fifteen ponds from shore in a
 * morning says those two once.
 *
 * ⚠ **Never anything about the ice (D3)**, and never the time. Filled in from another lake and not put
 * right, a thickness, a surface or an audience would be a dangerously wrong report with somebody's name
 * on it. Another answer belongs here only if being wrong about it can't mislead anyone about the ice.
 *
 * Here, apart from the sheet, so the rule is one function its property test can hold to.
 */

import { type ReportSheetState, selectedChips } from './reportSheet';
import type { ObservedFrom } from './types';
import { zonedInstantOnDayOf } from './zonedTime';

/** What a Report was begun with, kept beside its sheet so that isn't taken for something they've said. */
export interface StartedWith {
  observedFrom?: ObservedFrom;
  /** Noon of the day, as any day without a time is kept (`ReportSheetState.endDayMs`). */
  endDayMs?: number;
}

const NOON = 12 * 60;

/**
 * What the next Report takes from `last`: only what its author gave, so neither the sheet's own guess at
 * a time nor a word read out of their writing that they have yet to confirm. Without `timeZone`, no day:
 * the phone app's sheet has nowhere to show one that has no time.
 */
export function startedWith(
  last: ReportSheetState | undefined,
  timeZone?: string,
): StartedWith | undefined {
  if (last === undefined) return undefined;
  const given = <K extends 'observedFrom' | 'endTime'>(key: K) =>
    selectedChips(last, key).find((chip) => chip.tier === 'solid' && chip.defaulted !== true)
      ?.value;
  const observedFrom = given('observedFrom');
  const day = given('endTime')?.ms ?? last.endDayMs;
  const start: StartedWith = {
    ...(observedFrom !== undefined ? { observedFrom } : {}),
    ...(day !== undefined && timeZone !== undefined
      ? { endDayMs: zonedInstantOnDayOf(day, NOON, timeZone) }
      : {}),
  };
  return Object.keys(start).length > 0 ? start : undefined;
}

/** An empty sheet with what it starts with on it. */
export function sheetStartedWith(
  sheet: ReportSheetState,
  { observedFrom, endDayMs }: StartedWith,
): ReportSheetState {
  return {
    ...sheet,
    ...(endDayMs !== undefined ? { endDayMs } : {}),
    ...(observedFrom !== undefined
      ? {
          fields: {
            ...sheet.fields,
            observedFrom: {
              ...sheet.fields.observedFrom,
              chips: [{ key: observedFrom, value: observedFrom, tier: 'solid' }],
            },
          },
        }
      : {}),
  };
}

/**
 * The Report without what it was started with, as far as its author has left that alone: what they have
 * said on it themselves. A skate of its own, from a file or a watch, says better how it was seen and when.
 */
export function withoutStart<R extends { sheet: ReportSheetState; startedWith?: StartedWith }>(
  report: R,
): R {
  const { startedWith: start, ...rest } = report;
  if (start === undefined) return report;
  let { sheet } = report;
  const { observedFrom } = sheet.fields;
  if (!observedFrom.touched && observedFrom.chips.every((c) => c.value === start.observedFrom)) {
    sheet = { ...sheet, fields: { ...sheet.fields, observedFrom: { ...observedFrom, chips: [] } } };
  }
  if (sheet.endDayMs !== undefined && sheet.endDayMs === start.endDayMs) {
    const { endDayMs: _day, ...undated } = sheet;
    sheet = undated;
  }
  return { ...rest, sheet } as R;
}
