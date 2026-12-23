/**
 * **Someone went through the ice, as its author says it on the phone** (D501): what each tap does to the
 * section's answers, the time read from a clock alone, and when *Post* asks them to think about waiting.
 * Pure. The words and the shape are core's (`accident.ts`); the spot is `accidentPin.ts`'s.
 */

import {
  type AccidentInput,
  accidentSheet,
  isGraveOutcome,
  type PostSheet,
  type ReportSheetState,
  selectedValues,
  updateReport,
} from '@skating/core';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

type ListKey = 'who' | 'whyWeak' | 'gotOut';
type TextKey = 'whyNote' | 'gotOutNote' | 'rescue';

/** A tap on one of a row's answers, any number of which may be on. */
export function tapAccidentList<K extends ListKey>(
  accident: AccidentInput,
  key: K,
  value: NonNullable<AccidentInput[K]>[number],
): AccidentInput {
  const had = (accident[key] ?? []) as (typeof value)[];
  return {
    ...accident,
    [key]: had.includes(value) ? had.filter((v) => v !== value) : [...had, value],
  };
}

/** *How's everyone now?* tapped. The chosen one tapped again is taken back: it is never required. */
export function tapAccidentOutcome(
  accident: AccidentInput,
  outcome: NonNullable<AccidentInput['outcome']>,
): AccidentInput {
  const { outcome: was, ...rest } = accident;
  return was === outcome ? rest : { ...rest, outcome };
}

export function writeAccidentText(
  accident: AccidentInput,
  key: TextKey,
  text: string,
): AccidentInput {
  const { [key]: _was, ...rest } = accident;
  return text === '' ? rest : { ...rest, [key]: text };
}

/** The time, or *Not sure* (`undefined`). */
export function setAccidentAt(accident: AccidentInput, at: number | undefined): AccidentInput {
  const { at: _was, ...rest } = accident;
  return at === undefined ? rest : { ...rest, at };
}

/**
 * The instant for a time of day, with nobody asked the date: the last time it was that o'clock by when
 * they came off the ice, or by now with no end time given. An hour after the end still counts as the
 * same outing (core allows it: an end time is as loose as this one), and never later than now.
 * `clock` is any instant with that time of day on this phone, as a time picker gives it.
 */
export function accidentAtFor(clock: Date, endMs: number | undefined, now: number): number {
  const latest = endMs === undefined ? now : Math.min(endMs + HOUR, now);
  const at = new Date(latest);
  at.setHours(clock.getHours(), clock.getMinutes(), 0, 0);
  // By the calendar, not 24 hours, so the o'clock holds over a clock change.
  if (at.getTime() > latest) at.setDate(at.getDate() - 1);
  return at.getTime();
}

/**
 * The time again after the end time moved to another day, or `null` when it still fits. They said an
 * o'clock and never a date, so the o'clock is what is kept.
 */
export function rebasedAccidentAt(
  at: number | undefined,
  endMs: number | undefined,
  now: number,
): number | null {
  if (at === undefined || endMs === undefined) return null;
  if (at >= endMs - DAY && at <= endMs + HOUR) return null;
  const next = accidentAtFor(new Date(at), endMs, now);
  return next === at ? null : next;
}

/** Does the section still have to be told when they came off? With a time of its own, that stands for it. */
export function accidentNeedsEnd(sheet: ReportSheetState): boolean {
  const { accident } = sheet.scalars;
  return (
    accident !== undefined &&
    accident.at === undefined &&
    selectedValues(sheet, 'endTime').length === 0
  );
}

// ── Adding it, and its door ──────────────────────────────────────────────────────────────────────────────────────

/**
 * *Add*. *Now* goes from the end time when the sheet put it there itself (`EndTimeSection`): nobody
 * said it, and with an accident in the report the time they give for that is a better answer (D501).
 */
export function addAccident(sheet: ReportSheetState): ReportSheetState {
  const fresh = accidentSheet(sheet.openedAtMs);
  const { endTime } = sheet.fields;
  return {
    ...sheet,
    scalars: { ...sheet.scalars, accident: sheet.scalars.accident ?? fresh.scalars.accident },
    touchedScalars: { ...sheet.touchedScalars, accident: true },
    fields: endTime.touched
      ? sheet.fields
      : {
          ...sheet.fields,
          endTime: { ...endTime, chips: endTime.chips.filter((c) => c.key !== 'pinned') },
        },
  };
}

/**
 * A sheet turned to *Someone went through the ice* (core's `accidentSheet`): the section open and the
 * rest folded, on whatever the door already knew — the lake, the skate's times, its track.
 */
export function openAccident(post: PostSheet, reportId = post.reports[0]?.id ?? ''): PostSheet {
  return updateReport(
    post,
    reportId,
    (r) => ({
      ...r,
      sheet: {
        ...addAccident(r.sheet),
        collapsed: accidentSheet(r.sheet.openedAtMs).collapsed,
      },
    }),
    { quiet: true },
  );
}

// ── Waiting (`ACCIDENT_WAIT`) ─────────────────────────────────────────────────────────────────────

/** The section was on the report when it was opened to edit: the story is out already. */
type SheetFromReport = ReportSheetState & { accidentPublished?: true };

export function markAccidentPublished(post: PostSheet): PostSheet {
  return {
    ...post,
    reports: post.reports.map((r) =>
      r.sheet.scalars.accident === undefined
        ? r
        : { ...r, sheet: { ...r.sheet, accidentPublished: true } as SheetFromReport },
    ),
  };
}

/**
 * The first Report that tells of someone badly hurt or dead, and hasn't been told yet: *Post* says
 * `ACCIDENT_WAIT` once more for it. It asks and never makes them.
 */
export function reportToWaitOn(post: PostSheet): string | null {
  const found = post.reports.find(
    (r) =>
      isGraveOutcome(r.sheet.scalars.accident?.outcome) &&
      !(r.sheet as SheetFromReport).accidentPublished,
  );
  return found?.id ?? null;
}
