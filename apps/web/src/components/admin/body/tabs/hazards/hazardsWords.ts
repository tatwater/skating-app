import type { Season } from '@skating/core';

import { seasonYears } from '../../../shell/consoleTime';
import { recordDate } from '../../frame/bodyModel';

/**
 * **Every headline, empty state, summary and note the Hazards tab can say, in one place** — so a
 * test can call each and hold it to the rule (`hazardsWords.test.ts` calls every entry of
 * {@link HAZARDS_WORDS}; a new entry is held to it the moment it is added).
 *
 * **The rule (D3).** The tab describes the record, never the lake. It says what reports exist and
 * their state as reports — how many are open, how many archived — and, where a day carries an
 * unknown or an archived report has no recorded end, that the hazard may still have been on the
 * lake. It never says, as a statement about the lake or the season, that hazards are gone, clear,
 * healed, resolved, or that the ice is safe or fine ({@link LAKE_CLAIM}). An empty record is *no
 * hazard reports on record*, never *no hazards*. "Voted it gone" names a vote people cast on one
 * report, attributed and counted ({@link VOTE_WORDS}), and is never a headline.
 */

/** Words that, said about the lake or the season, would read as an all-clear. */
export const LAKE_CLAIM =
  /\b(gone|clear|cleared|all[- ]clear|heal|healed|healing|safe|safely|resolved|fine|ok|okay|skateable|solid|ended)\b/i;

/** What a string on the tab may be about: one context, so every entry can be called alike. */
export type WordsContext = {
  /** "Mascoma" — the body as the copy names it. */
  body: string;
  current: boolean;
  season: Season;
  /** The watch's opening day (a UTC midnight), or `null`. */
  watchOpenedAt: number | null;
  /** Open reports this season, and archived ones. */
  open: number;
  archived: number;
  /** One day: reports known on the lake, and archived ones that may have been. */
  count: number;
  unknown: number;
  /**
   * Hazards with no recorded end first reported that day (each a mark) — or, for a strip, in all.
   */
  reported: number;
  /** The read stopped at its most hazards. */
  capped: boolean;
  /** Archived reports with no recorded end, on one strip. */
  unknownEnds: number;
  /** One strip: days with any report, and days with some unknown. */
  markedDays: number;
  unsureDays: number;
  /** Two strips are drawn, so each note names its winter. */
  named: boolean;
  /** Patterns in this season's Pre-Season Pass (its open pattern tasks on the body, GR49). */
  patterns: number;
  /** Patterns still waiting but in no pass: they wait for next July's (GR49). */
  waiting?: number;
  /** The counts stopped at the server's bound: each is a floor. */
  patternsCapped?: boolean;
};

/** A context with nothing in it but `over`: a string that reads only some of it. */
export function wordsContext(over: Partial<WordsContext> = {}): WordsContext {
  return {
    body: 'this body',
    current: true,
    season: 0,
    watchOpenedAt: null,
    open: 0,
    archived: 0,
    count: 0,
    unknown: 0,
    reported: 0,
    capped: false,
    unknownEnds: 0,
    markedDays: 0,
    unsureDays: 0,
    named: false,
    patterns: 0,
    ...over,
  };
}

/**
 * "3 Oct 2026": a record's day (the watch's opening) is a calendar day kept at its UTC midnight, so
 * it is the day it names, never moved into the viewer's zone.
 */
export const dateWords = (at: number): string => recordDate(at);

/** "2026–27": the console's one season word. */
export const seasonWord: (season: Season) => string = seasonYears;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "since the watch opened 3 Oct 2026", "this winter", "in 2025–26". */
function when(c: WordsContext): string {
  if (!c.current) return `in ${seasonWord(c.season)}`;
  return c.watchOpenedAt === null
    ? 'this winter'
    : `since the watch opened ${dateWords(c.watchOpenedAt)}`;
}

export const HAZARDS_WORDS = {
  /** The headline over a winter with no open report. */
  quietHeadline: (c: WordsContext): string =>
    c.archived > 0
      ? `No open reports · ${c.archived} archived`
      : c.current
        ? 'No hazard reports yet'
        : 'No hazard reports on record',

  /** The line under it. */
  quietDetail: (c: WordsContext): string =>
    c.archived > 0
      ? `${plural(c.archived, 'hazard report', 'hazard reports')} on ${c.body} ${when(c)}, ${c.archived === 1 ? 'archived' : 'each archived'} by skaters’ votes. An archived report has no recorded end, so the hazard may still have been on the lake. No open report is not a reading of the ice.`
      : `There are no hazard reports on record for ${c.body} ${when(c)}. No reports is not a reading of the ice.`,

  /**
   * One day, as its strip's title and today's line write it. A mark's hazard is *first reported*
   * that day — never ended, never gone after it.
   */
  day: (c: WordsContext): string => {
    const firsts = c.reported > 0 ? `, ${c.reported} first reported this day` : '';
    if (c.unknown > 0) {
      return c.count > 0
        ? `At least ${c.count} reported on the lake${firsts}, ${c.unknown} unknown`
        : `${c.unknown} unknown: archived, may still have been on the lake`;
    }
    if (c.capped) {
      return c.count > 0
        ? `At least ${c.count} reported on the lake${firsts}`
        : 'No reports counted; the count stopped short';
    }
    return c.count > 0 ? `${c.count} reported on the lake${firsts}` : 'No hazard reports';
  },

  /** What a reader hears for one strip. */
  lineSummary: (c: WordsContext): string => {
    if (c.markedDays === 0) {
      return c.capped ? 'No reports counted; the count stopped short' : 'No hazard reports';
    }
    const days = `${plural(c.markedDays, 'day', 'days')} with hazard reports`;
    const firsts =
      c.reported === 0
        ? ''
        : `, ${plural(c.reported, 'first report', 'first reports')} with no recorded end`;
    const some = c.unsureDays === 0 ? '' : `, ${c.unsureDays} with some unknown`;
    return `${days}${firsts}${some}${c.capped ? '; each a floor' : ''}`;
  },

  /**
   * What the winters' strips count, for their keyboard stop and their table of days. The server
   * counts the viewer's own days, so the strips need no zone of their own.
   */
  stripsName: (_c: WordsContext): string => 'Hazard reports on the lake, by day',
  /** The axis's 29 February in a winter without one: never "not yet", a day that never comes. */
  noSuchDay: (_c: WordsContext): string => 'No 29 February this winter',
  /**
   * The strips' caption, drawn whenever a mark is: what a mark is, and that the days after it say
   * nothing about the lake.
   */
  marksCaption: (_c: WordsContext): string =>
    'A bright mark is the day a hazard with no recorded end was first reported. How long it stayed on the lake isn’t recorded; the days after it are not a reading of the ice.',

  /**
   * Archived reports with no recorded end, on a strip that marks their first reports. `reported` is
   * the marks the strip draws in all. The read says each hazard's state (B01-3n), so every one is
   * marked; a read from before it did leaves one first reported on the strip's last day (today, or
   * the season's last) a bar until the day after says it was archived, so "each is marked" is said
   * only when every one is — otherwise how many are, and that the rest are counted without one.
   */
  unknownEndsNote: (c: WordsContext): string => {
    const n = c.unknownEnds;
    const lead = c.named ? `${seasonWord(c.season)}: ` : '';
    const marked =
      c.reported >= n
        ? `${n === 1 ? 'It is' : 'Each is'} marked on the day it was first reported`
        : `${c.reported} ${c.reported === 1 ? 'is' : 'are'} marked on the day first reported, and the rest counted that day without a mark`;
    return `${lead}${n === 1 ? '1 archived report has' : `${n} archived reports have`} no recorded end. ${marked}; from then on, every day counts ${n === 1 ? 'it' : 'them'} as unknown: ${n === 1 ? 'the hazard' : 'each hazard'} may still have been on the lake.`;
  },

  /** A count that stopped short. */
  cappedNote: (c: WordsContext): string =>
    `${c.named ? `${seasonWord(c.season)}: ` : ''}The count stopped short of every hazard reported; each day is at least what it shows.`,

  /** Today, under the strips: the strips' own day, which is the viewer's. */
  todayLine: (c: WordsContext): string => `Today: ${HAZARDS_WORDS.day(c)}`,

  /** The archived group's head. */
  archivedGroup: (c: WordsContext): string =>
    c.current ? 'Archived this winter' : `Archived in ${seasonWord(c.season)}`,

  /**
   * The Promotion section's first line (GR49): the lake's patterns in this season's Pre-Season Pass
   * (D301's name; invented, for the copy pass).
   */
  patternsLine: (c: WordsContext): string =>
    c.patternsCapped === true
      ? `At least ${c.patterns.toLocaleString('en-US')} patterns on ${c.body} wait in the Pre-Season Pass; the count stopped short`
      : c.patterns === 0
        ? `No patterns on ${c.body} wait in the Pre-Season Pass`
        : `${plural(c.patterns, 'pattern', 'patterns')} on ${c.body} ${c.patterns === 1 ? 'waits' : 'wait'} in the Pre-Season Pass`,

  /**
   * Its second line (GR49): the patterns still waiting that no pass holds — recomputed after the July
   * run, they wait for next July's. Drawn only when there are some.
   */
  waitingLine: (c: WordsContext): string => {
    const n = c.waiting ?? 0;
    const lead = c.patternsCapped === true && n > 0 ? 'At least ' : '';
    if (n === 0) {
      return c.patterns === 0
        ? 'No patterns wait for next July’s pass'
        : 'No more wait for next July’s pass';
    }
    const count =
      c.patterns === 0 ? plural(n, 'pattern', 'patterns') : `${n.toLocaleString('en-US')} more`;
    return `${lead}${count} ${n === 1 ? 'waits' : 'wait'} for next July’s pass`;
  },

  /** The Promotion section's note when the counts couldn't be read. */
  passFailed: (_c: WordsContext): string => 'The Pre-Season Pass couldn’t be read',
} as const satisfies Record<string, (c: WordsContext) => string>;

/**
 * **A lit hazard's merged reports** (B01-7d, GR47): what folded into it, each by its kind, who
 * reported it and how it was merged, and *Unmerge* — a reason asked, the pin back on the lake as its
 * own report. Reports about reports: nothing here says anything about the lake (D3).
 */
export const FOLD_WORDS = {
  /** *Merged with 2 other reports*. */
  mergedWith: (n: number, capped: boolean): string =>
    capped
      ? `Merged with at least ${n.toLocaleString('en-US')} other reports`
      : `Merged with ${plural(n, 'other report', 'other reports')}`,
  /** One folded report: *Open water · reported 12 Jan 2027 by Sam*. */
  pin: (type: string, day: string, by: string | null): string =>
    by === null ? `${type} · reported ${day}` : `${type} · reported ${day} by ${by}`,
  /** How it was folded: by the automatic rule, or by whom. */
  merged: (day: string, by: string | null): string =>
    by === null ? `Merged automatically ${day}` : `Merged by ${by} ${day}`,
  /** A fold no merge row records (one from before every merge was audited). */
  mergeNotRecorded: 'How it was merged isn’t on record',
  unmerge: 'Unmerge',
  /** *Unmerge*'s name for a reader: which report it separates. */
  unmergeLabel: (pin: string): string => `Unmerge ${pin}`,
  dialogTitle: 'Unmerge this report?',
  dialogBody:
    'It goes back on the lake as a report of its own, and the automatic rule won’t merge the two again. Both reports keep their record. The undo merges them back.',
  failed: 'The merged reports couldn’t be read',
  what: 'The unmerge',
  receipt: 'Report unmerged',
} as const;

/**
 * **The pins taken down** (Bo45): what a moderator hid or removed, and what its author withdrew, for
 * staff. None of it is on the map for skaters, and none is counted among the reports on the lake. A
 * takedown is a decision about a report — that it shouldn't be shown — never a word about the ice:
 * nothing here says a hazard is gone or the lake clear (D3; {@link LAKE_CLAIM}).
 */
export const TAKEDOWN_WORDS = {
  /** The group's name, by the winter on screen. */
  group: (current: boolean, season: Season): string =>
    current ? 'Taken down this winter' : `Taken down in ${seasonWord(season)}`,
  /** The group's count, a floor when the read stopped short. */
  count: (n: number, capped: boolean): string => (capped ? `${n}+` : `${n}`),
  /** Under the group's head: why none of it is above. */
  offMap: 'Not on the map for skaters, and not counted under On the lake.',
  /** When the read stopped short of every one. */
  capped: (n: number, current: boolean): string =>
    `The newest ${n} are listed. More were taken down ${current ? 'this winter' : 'that winter'}; History has every decision.`,
  /** Each row's tag. */
  notOnMap: 'Not on the map',
  /** Who drew it: *Reported 12 Jan 2027 by Sam*. */
  reported: (day: string, by: string | null): string =>
    by === null ? `Reported ${day}` : `Reported ${day} by ${by}`,
  /** A moderator's decision: *Hidden by Avery 3 Feb 2027*, its who or when left out when unknown. */
  decision: (kind: 'hidden' | 'removed', day: string | null, by: string | null): string => {
    const verb = kind === 'hidden' ? 'Hidden' : 'Removed';
    if (day === null && by === null) return `${verb} · who and when aren’t on record`;
    return [verb, by === null ? null : `by ${by}`, day].filter((p) => p !== null).join(' ');
  },
  /** Its author took it back: *Withdrawn by Sam, its author, 3 Feb 2027*. */
  withdrawn: (day: string, by: string | null): string =>
    by === null ? `Withdrawn by its author ${day}` : `Withdrawn by ${by}, its author, ${day}`,
  /**
   * When a withdrawn pin is due to be erased: a pin on this list isn't erased yet, so a day to come
   * reads *To be erased*, a day gone by that the sweep hasn't reached yet reads as overdue, and a pin
   * a decision or a flag holds has no day at all.
   */
  toBeErased: (day: string | null, passed: boolean): string =>
    day === null
      ? 'No erasure date set while something holds it'
      : passed
        ? `Due to be erased ${day}, not erased yet`
        : `To be erased ${day}`,
  /** A decision's reason, as the moderator wrote it. */
  reason: (reason: string): string => `“${reason}”`,
  /** A pin archived by skaters' votes before or after it was taken down. */
  archived: 'Also archived by skaters’ votes',
  restore: 'Restore',
  /** *Restore*'s name for a reader: which pin it puts back. */
  restoreLabel: (pin: string): string => `Restore ${pin}`,
  failed: 'The taken-down pins couldn’t be read',
  what: 'The restore',
  receipt: 'Pin restored',
} as const;

/**
 * Words that would make a reported crossing read as a recommendation — that the ridge is safe,
 * passable or fine to cross here. A crossing is a report that someone crossed there, with its age,
 * and nothing more (D3; `ridge_crossing` is a passage marker, never an all-clear).
 */
export const CROSSING_CLAIM =
  /\b(safe|safely|passable|crossable|ok|okay|fine|good|recommended|go|clear|open)\b|(ok|okay|clear|safe|fine|good) to cross|way across/i;

/**
 * **A reported crossing, in plain words** — never the skater app's "Still crossable" or its
 * positive green: the console says someone crossed there, how many said so again, and how long ago.
 */
export const CROSSING_WORDS = {
  /** The row's kicker and the map mark's name. */
  label: 'Reported crossing',
  /** A day's crossings, said on their own: reports that someone crossed, nothing more. */
  live: (n: number): string => (n === 1 ? '1 reported crossing' : `${n} reported crossings`),
  /** How many more skaters reported the same crossing. */
  again: (n: number): string =>
    n === 0 ? 'No other report' : `Reported again ${n === 1 ? 'once' : `${n} times`}`,
} as const;

/**
 * **A report whose shape the map can't draw** (`hazardDrawing`): the words say the *shape* is
 * unknown, never the hazard — and a report with no usable point is said to be off the map, never
 * gone (D3).
 */
export const SHAPE_WORDS = {
  /** The pin's caption and the row's note: drawn as a pin at about where it was reported. */
  unknown: 'Shape unknown',
  /** The row's note when the stored geometry holds no usable point: nothing is drawn. */
  nowhere: 'Not on the map',
} as const;

/**
 * The one place "gone" may appear: the votes people cast on one report, counted and attributed —
 * a hazard row's gone-vote squares, and their column.
 */
export const VOTE_WORDS = {
  goneVotes: (n: number, of: number): string =>
    `${plural(n, 'skater', 'skaters')} voted it gone; ${of} archive it`,
  column: 'Gone votes',
} as const;
