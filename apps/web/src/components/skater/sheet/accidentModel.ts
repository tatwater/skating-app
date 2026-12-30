/** The accident section's own small rules, pure (D503): its answers, and which day a clock means. */

import {
  type AccidentInput,
  instantForClockAtOrBefore,
  isGraveOutcome,
  type PostSheet,
  type SheetReport,
  type ThinIceContext,
} from '@skating/core';
import { timeInputToMinuteOfDay, toTimeInput } from '@/lib/reportForm';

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

/**
 * How they were out there, with one answer given, changed, or (undefined) taken back; nothing said at all is
 * no context. Asked under a thin reading and, for what they had with them, when someone went through: one
 * answer, wherever it's given.
 */
export function patchThinIceContext(
  context: ThinIceContext | undefined,
  patch: { [K in keyof ThinIceContext]?: ThinIceContext[K] | undefined },
): ThinIceContext | undefined {
  const next = Object.fromEntries(
    Object.entries({ ...context, ...patch }).filter(([, v]) => v !== undefined),
  ) as ThinIceContext;
  return Object.keys(next).length > 0 ? next : undefined;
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

/** The Report to ask *You might want to wait a little* about at *Post*, or `undefined`. */
export function graveReport(post: PostSheet): SheetReport | undefined {
  return post.reports.find((r) => isGraveOutcome(r.sheet.scalars.accident?.outcome));
}
