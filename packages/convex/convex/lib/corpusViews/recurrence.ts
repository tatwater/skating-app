/**
 * **The Recurrence lane's rows and items** (B01-7d, board 4.8), behind `lib/corpusTaskViews.ts`'
 * switch: a pattern seen in two or more winters that a season's Pre-Season Pass opened with (its
 * task, kind `pattern`), and — on the lane's read-only tabs (GR40) — the pattern rows themselves:
 * *1 winter* (this season's, seen once, fork 9), *Suppressed*, *Promoted* and *Stale* (corpus-wide,
 * every season, newest first, each through its own index with a lower bound). A read-only row has no
 * task: it carries its own `can` (*Unsuppress* on the Suppressed tab) and no lock.
 *
 * **What a pattern is** (GR50, D3): what was reported in these winters — never what will form. A row
 * draws the lake and its sub-area (GR42; *Black Point to Wood Island* is not drawn: no rule makes it),
 * the family and type, its pins and people, a tick per pin in its winter (`memberReportedAt`, GR41; a
 * row computed before it draws its winters seen or not, `days: null`), the winters seen of the window,
 * the middle half of its first reports, and whether a pin of it is also a Promotion candidate
 * (`linkedSubjectId`, GR37, the opening's snapshot). The item adds the members (at most 50, `capped`)
 * with their authors and confirmations, the representative pin's shape and author, the nearest
 * landmark to it (GR42), the suggested feature type, and when the pattern was computed.
 *
 * PLACEHOLDER (S8, B01-7d): the seams' stub. The shapes are the contract's; the builders throw until
 * S8 writes them — no pass task is filed before then, so the task builders are never reached, and
 * the read-only tabs' page throws as Y's Place names page did before S7.
 */

import type {
  BodyFeatureType,
  CorpusListOrder,
  HazardType,
  RecurrenceFamily,
  Season,
} from '@skating/core';
import type { Id } from '../../_generated/dataModel';
import type { CorpusCan } from '../corpusRules';
import type { CorpusPersonRef } from '../corpusTaskViews';
import type { CorpusReader, LaneViewContext } from './shared';

/** A Recurrence row's tab: its open tasks (`twoOrMore`), or one of the read-only tabs (GR40). */
export type RecurrenceTab = 'twoOrMore' | 'oneWinter' | 'suppressed' | 'promoted' | 'stale';
/** The read-only tabs: pattern rows, no task. */
export type RecurrenceReadOnlyTab = Exclude<RecurrenceTab, 'twoOrMore'>;

/** One winter of the window, as a row's strip draws it. */
export type RecurrenceWinterView = {
  season: Season;
  seen: boolean;
  /** Each pin's day of the season (`memberReportedAt`, GR41); `null`: not recorded. */
  days: number[] | null;
};

/** What every Recurrence row draws, task or not. */
export type RecurrenceFacts = {
  lane: 'recurrence';
  pattern: Id<'hazardRecurrence'>;
  /** The pattern's lake, as named. */
  lake: string;
  /** The pattern's sub-area's name (GR42); `null` with none. */
  place: string | null;
  family: RecurrenceFamily;
  type: HazardType;
  pins: number;
  people: number;
  winters: RecurrenceWinterView[];
  /** Winters seen, of `window`. */
  seen: number;
  window: number;
  /** The middle half of its first reports, as days of the season (P25–P75). */
  firstReported: { p25: number; p75: number };
  /** A pin of it is also a Promotion candidate (GR37, the opening's snapshot). */
  alsoCandidate: boolean;
  tab: RecurrenceTab;
};

/** A Recurrence task row's own facts (the frame adds the task, the lake as its body, `can`, the lock). */
export type RecurrenceRowFacts = RecurrenceFacts & { tab: 'twoOrMore' };

/**
 * **A read-only tab's row** (GR40): a pattern with no task. `ref` is its `?item=` (`pattern:<id>`);
 * `can` holds *Unsuppress* on the Suppressed tab (the rung's `offers`), nothing elsewhere; never a lock.
 */
export type RecurrencePatternRowView = RecurrenceFacts & {
  tab: RecurrenceReadOnlyTab;
  ref: string;
  can: CorpusCan;
  decided: null;
};

/** One pin of a pattern, as the item's *Pins* table draws it. */
export type PatternMemberView = {
  hazard: Id<'hazards'>;
  season: Season;
  reportedAt: number;
  by: CorpusPersonRef | null;
  confirms: number;
  /** The pin the pattern's shape is taken from. */
  representative: boolean;
};

/** What a Recurrence item adds to its row, task or not. */
export type RecurrenceItemExtra = {
  /** At most 50 (`capped`), newest winter first. */
  members: PatternMemberView[];
  membersCapped: boolean;
  /** The shape it would keep: the representative pin's (`[lng, lat]` rings) and its author. */
  representative: {
    hazard: Id<'hazards'>;
    rings: [number, number][][];
    radiusMeters: number | null;
    bufferMeters: number | null;
    by: CorpusPersonRef | null;
  } | null;
  /** The nearest landmark to the representative pin (GR42): *Near Black Point*; `null` with none. */
  nearLandmark: string | null;
  /** The type the pattern suggests (*Suggested*, Review 11 rule 3); `null` with none. */
  suggestedType: BodyFeatureType | null;
  /** When the pattern was computed (*Computed 2 Jul*: the run's, never a person's). */
  computedAt: number;
};

/** A Recurrence task item's own facts. */
export type RecurrenceItemFacts = RecurrenceRowFacts & RecurrenceItemExtra;
/** A read-only tab's item: the pattern, no task. */
export type RecurrencePatternItemView = RecurrencePatternRowView & RecurrenceItemExtra;

/** What `listPage` asks of a read-only tab. */
export type RecurrenceTabPageArgs = {
  tab: RecurrenceReadOnlyTab;
  /** The search, already trimmed and floored (`''`: none). */
  q: string;
  order: CorpusListOrder;
  cursor: string | null;
  endCursor: string | null;
  pageSize: number;
};

/** One page of a read-only tab, in `listPage`'s shape less `pending` (the dispatcher adds it). */
export type RecurrenceTabPage = {
  rows: RecurrencePatternRowView[];
  isDone: boolean;
  continueCursor: string;
  splitCursor?: string;
  pageStatus?: string;
  scanBudgetSpent: boolean;
};

/** A Recurrence task row. PLACEHOLDER (S8, B01-7d): throws until S8 writes it. */
export async function recurrenceRowOf(_view: LaneViewContext): Promise<RecurrenceRowFacts> {
  throw new Error('PLACEHOLDER (S8, B01-7d): the Recurrence row is not written yet');
}

/** A Recurrence task item. PLACEHOLDER (S8, B01-7d): throws until S8 writes it. */
export async function recurrenceItemOf(_view: LaneViewContext): Promise<RecurrenceItemFacts> {
  throw new Error('PLACEHOLDER (S8, B01-7d): the Recurrence item is not written yet');
}

/** A page of a read-only tab (GR40). PLACEHOLDER (S8, B01-7d): throws until S8 writes it. */
export async function recurrenceTabPage(
  _r: CorpusReader,
  _args: RecurrenceTabPageArgs,
): Promise<RecurrenceTabPage> {
  throw new Error('PLACEHOLDER (S8, B01-7d): the Recurrence tabs are not written yet');
}

/**
 * A pattern in no pass, as its item (`?item=pattern:<id>` when `passTaskOfRef` finds no task); `null`
 * for no such row. PLACEHOLDER (S8, B01-7d): throws until S8 writes it.
 */
export async function patternItemOf(
  _r: CorpusReader,
  _id: Id<'hazardRecurrence'>,
): Promise<RecurrencePatternItemView | null> {
  throw new Error('PLACEHOLDER (S8, B01-7d): the pattern item is not written yet');
}
