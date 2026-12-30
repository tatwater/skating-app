import {
  BODY_FEATURE_TYPE_LABELS,
  type BodyFeatureType,
  hazardTypeLabel,
  timingWindowLabel,
  waterBodyDisplayName,
  winterWords,
} from '@skating/core';

import { dayMonth } from '../../../shell/consoleTime';
import { type CorpusCan, type CorpusItemOf, type CorpusRowOf, isTaskView } from '../../corpusTypes';
import { RECURRENCE_WORDS as W } from './recurrenceWords';

/**
 * **A Recurrence row or item → what board 4.8 draws** (B01-7d), pure, so each rule is tested without a
 * page. Every fact is the server's (`lib/corpusViews/recurrence.ts`): a task's pattern (*2 or more
 * winters*) or a read-only tab's pattern row (GR40: *1 winter*, *Suppressed*, *Promoted*, *Stale*),
 * which carries no task, no body and no lock. Nothing here says anything about the ice (D3): a pattern
 * is what was reported in these winters.
 */

export type RecurrenceItem = CorpusItemOf<'recurrence'>;
export type RecurrenceRow = CorpusRowOf<'recurrence'>;
/** The task's item (it carries `taskId`, its body and its lock). */
export type RecurrenceTaskItem = Extract<RecurrenceItem, { taskId: string }>;

/** The verbs the handler draws, each from `item.can`. */
export type RecurrenceVerb =
  | 'promotePattern'
  | 'suppressPattern'
  | 'unsuppressPattern'
  | 'recompute';

/** A decision as the inspector hands it to its writes. */
export type RecurrenceDecision =
  | { verb: 'promotePattern'; type: BodyFeatureType; note: string; reason: string }
  | { verb: 'suppressPattern'; reason: string }
  | { verb: 'unsuppressPattern'; reason: string }
  | { verb: 'recompute' };

// ── The strip ───────────────────────────────────────────────────────────────────────────────────

/** The strip's first day, of the season (1 November: July 1 is day 0). */
export const STRIP_FIRST_DAY = 123;
/** The strip's span in days: November through March. */
export const STRIP_DAYS = 151;
/** Each month's first day on the strip, from its start (N D J F M). */
export const STRIP_MONTHS = [0, 30, 61, 92, 120] as const;

/** One winter of the strip as drawn: its words, seen or not, each pin's place across it (0–1). */
export type WinterCell = {
  season: number;
  label: string;
  seen: boolean;
  /** The winter hadn't ended when the pattern was computed (the server's `wintersOf`). */
  underway: boolean;
  /** Each pin's place, 0 at 1 November to 1 at 31 March, clamped; `null`: dates not recorded. */
  ticks: number[] | null;
  /** A reader's words for the cell. */
  aria: string;
};

/** A day of the season as a place across the strip, clamped to its ends. */
export function stripPlace(day: number): number {
  return Math.min(1, Math.max(0, (day - STRIP_FIRST_DAY) / STRIP_DAYS));
}

/** The row's winters as the strip draws them, oldest first. */
export function winterCells(row: Pick<RecurrenceRow, 'winters'>): WinterCell[] {
  return [...row.winters]
    .sort((a, b) => a.season - b.season)
    .map((w) => {
      const label = winterWords(w.season);
      const ticks =
        !w.seen || w.days === null ? null : [...w.days].sort((a, b) => a - b).map(stripPlace);
      return {
        season: w.season,
        label,
        seen: w.seen,
        underway: w.underway,
        ticks,
        aria: W.winterLabel(label, ticks === null ? null : ticks.length, w.seen, w.underway),
      };
    });
}

// ── The row ─────────────────────────────────────────────────────────────────────────────────────

const MONTH_SHORT: Readonly<Record<string, string>> = {
  January: 'Jan',
  February: 'Feb',
  March: 'Mar',
  April: 'Apr',
  May: 'May',
  June: 'Jun',
  July: 'Jul',
  August: 'Aug',
  September: 'Sep',
  October: 'Oct',
  November: 'Nov',
  December: 'Dec',
};

/**
 * The first reports' middle half as the board writes it — core's window (`timingWindowLabel`), its
 * months short and its first word capitalized: *Late Jan to Feb*; `null` with none.
 */
export function firstReportedWords(row: Pick<RecurrenceRow, 'firstReported'>): string | null {
  const words = timingWindowLabel(row.firstReported.p25, row.firstReported.p75);
  if (words === null) return null;
  const short = words.replace(/[A-Z][a-z]+/g, (m) => MONTH_SHORT[m] ?? m);
  return short.charAt(0).toUpperCase() + short.slice(1);
}

/** What a list row draws besides its strip. */
export type RecurrenceRowView = {
  lake: string;
  place: string | null;
  kind: string;
  pinsPeople: string;
  seen: string;
  seenLabel: string;
  when: string | null;
  alsoCandidate: boolean;
  /** A read-only tab's row: what was decided of it (none on a task's row). */
  status: string | null;
};

const STATUS: Record<RecurrenceRow['tab'], string | null> = {
  twoOrMore: null,
  oneWinter: null,
  suppressed: W.rowSuppressed,
  promoted: W.rowPromoted,
  stale: W.rowStale,
};

export function recurrenceRowView(row: RecurrenceRow): RecurrenceRowView {
  return {
    lake: waterBodyDisplayName(row.lake),
    place: row.place,
    kind: hazardTypeLabel(row.type),
    pinsPeople: W.pinsPeople(row.pins, row.people),
    seen: W.seenFigure(row.seen, row.window),
    seenLabel: W.seenLabel(row.seen, row.window),
    when: firstReportedWords(row),
    alsoCandidate: row.alsoCandidate,
    status: STATUS[row.tab],
  };
}

/** *Open in Body →*: the lake's Hazards tab, where its patterns and pins are. */
export const patternBodyPath = (bodyId: string): string =>
  `/admin/body/${encodeURIComponent(bodyId)}?tab=hazards`;

// ── The item ────────────────────────────────────────────────────────────────────────────────────

/** Whether the item's `can` offers `verb`: present and `null` (allowed). */
export function offered(item: { can: CorpusCan }, verb: RecurrenceVerb): boolean {
  return item.can[verb] === null;
}

/**
 * Each refusal `can` holds, said once in the body (never a disabled button), without repeats — none on
 * a decided pattern: its `can` holds the lock's words, which the frame's decided line already says.
 */
export function refusalsSaid(item: { can: CorpusCan; decided: unknown }): string[] {
  if (item.decided !== null) return [];
  const verbs: RecurrenceVerb[] = [
    'promotePattern',
    'suppressPattern',
    'unsuppressPattern',
    'recompute',
  ];
  const out: string[] = [];
  for (const v of verbs) {
    const r = item.can[v];
    if (typeof r === 'string' && !out.includes(r)) out.push(r);
  }
  return out;
}

/** Whether the item is a task still waiting on a decision here (a read-only tab's never is). */
export function isOpenTask(item: RecurrenceItem, lockedNow: boolean): boolean {
  return isTaskView(item) && item.decided === null && !lockedNow;
}

/** The three stats over the pins: *Seen*, *Pins*, *First reported*. */
export function statsOf(item: RecurrenceItem): {
  seen: { value: string; sub: string };
  pins: { value: string; sub: string };
  first: { value: string; sub: string };
} {
  // A winter not over when computed is no winter without pins: it is left out of the line.
  const missed = winterCells(item)
    .filter((c) => !c.seen && !c.underway)
    .map((c) => c.label);
  return {
    seen: {
      value: W.seenFigure(item.seen, item.window),
      sub: missed.length === 0 ? W.everyWinter : W.noPinsIn(missed.join(', ')),
    },
    pins: { value: item.pins.toLocaleString('en-US'), sub: W.fromPeople(item.people) },
    first: { value: firstReportedWords(item) ?? W.notRecorded, sub: W.theMiddleHalf },
  };
}

/** One row of the *Pins* table. */
export type PinRow = {
  id: string;
  winter: string;
  reported: string;
  by: string;
  bySrc?: string | undefined;
  confirms: string;
  representative: boolean;
};

/** The *Pins* table, newest first (the server's order), in the console's zone. */
export function pinRows(item: RecurrenceItem, timeZone?: string): PinRow[] {
  return item.members.map((m) => ({
    id: m.hazard,
    winter: winterWords(m.season),
    reported: dayMonth(m.reportedAt, timeZone),
    by: m.by?.displayName ?? W.someoneGone,
    bySrc: m.by?.profileImageUrl,
    confirms: m.confirms.toLocaleString('en-US'),
    representative: m.representative,
  }));
}

/** The representative's shape kind, from what it carries: a radius is a point, a band a line. */
export function shapeKind(
  rep: NonNullable<RecurrenceItem['representative']>,
): 'point' | 'line' | 'outline' {
  if (rep.radiusMeters !== null) return 'point';
  if (rep.bufferMeters !== null) return 'line';
  return 'outline';
}

/** *Becomes*' shape line: *Kate Donovan’s line, 20 m buffer*; `null` with no representative. */
export function shapeLine(item: RecurrenceItem): string | null {
  const rep = item.representative;
  if (rep === null) return null;
  const kind = shapeKind(rep);
  return W.shapeWords(rep.by?.displayName ?? null, kind, rep.radiusMeters ?? rep.bufferMeters);
}

/** The type *Becomes* opens on: the pattern's suggestion (*Suggested*), else the first type. */
export function defaultType(
  item: RecurrenceItem,
  types: readonly BodyFeatureType[],
): BodyFeatureType {
  return item.suggestedType ?? (types[0] as BodyFeatureType);
}

/** A type's words. */
export const typeWords = (type: BodyFeatureType): string => BODY_FEATURE_TYPE_LABELS[type];

/** The receipt a landed decision raises, in the present tense. */
export function receiptOf(item: RecurrenceItem, d: RecurrenceDecision): { title: string } {
  const lake = waterBodyDisplayName(item.lake);
  switch (d.verb) {
    case 'promotePattern':
      return { title: W.promotedReceipt(lake, typeWords(d.type)) };
    case 'suppressPattern':
      return { title: W.suppressedReceipt(lake) };
    case 'unsuppressPattern':
      return { title: W.unsuppressedReceipt(lake) };
    case 'recompute':
      return { title: W.recomputeReceipt(lake) };
  }
}
