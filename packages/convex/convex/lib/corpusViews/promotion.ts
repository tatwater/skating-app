/**
 * **The Promotion candidates lane's rows and items** (B01-7d, board 4.9), behind
 * `lib/corpusTaskViews.ts`' switch: a pin of the last winter that a season's Pre-Season Pass opened
 * with (its task, kind `candidate`), cross-lake — visible, not merged away, not promoted, ranked above
 * zero by `rankPromotionCandidates` (GR34). Its decided tabs, *Promoted* and *Left hidden*, are the
 * season's tasks decided so (`by_season_lane_status`).
 *
 * A row draws the pin's lake and sub-area (GR42) and town, its type and what it becomes, its shape
 * (`thumb`: the pin's own rings, never the lake's shore — GR44, 7c's GR25 rule), who reported it and
 * when, its confirmations and *gone* votes (*No one voted it gone*: a count of votes, never a state
 * of the ice, GR50), its season line (each confirmation, at most 30, `capped`; when it was voted
 * healed), its description, and its pattern when one holds it (`linkedSubjectId`, GR37). The item adds
 * the shape whole, its author, every confirmation with who made it, and the nearest landmark.
 *
 * PLACEHOLDER (S8, B01-7d): the seams' stub. The shapes are the contract's; the builders throw until
 * S8 writes them — no pass task is filed before then, so nothing reaches them.
 */

import type { BodyFeatureType, HazardGeometryKind, HazardType, Season } from '@skating/core';
import type { Doc, Id } from '../../_generated/dataModel';
import type { CorpusPersonRef } from '../corpusTaskViews';
import type { CorpusReader, LaneViewContext, ThumbRing } from './shared';

/** A Promotion candidates row's own facts (the frame adds the task, the pin's lake, `can`, the lock). */
export type PromotionRowFacts = {
  lane: 'promotion';
  hazard: Id<'hazards'>;
  /** The pin's lake, as named. */
  lake: string;
  /** The pin's sub-area's name (GR42); `null` with none. */
  place: string | null;
  /** The lake's lead town and state (*Enfield NH*); `null` before its geometry facts. */
  town: string | null;
  type: HazardType;
  /** What it becomes when promoted (`promotionTargetFor`). */
  becomes: BodyFeatureType;
  /** The pin's shape, for *Point, 8 m radius* (the web words it). */
  shape: { kind: HazardGeometryKind; radiusMeters: number | null; bufferMeters: number | null };
  /** The thumbnail: the pin's own shape, simplified (GR44). */
  thumb: ThumbRing[];
  reported: { at: number; by: CorpusPersonRef | null };
  confirms: number;
  /** *Gone* votes: a count of votes, never a state of the ice (GR50). */
  gone: number;
  /** The season line: each confirmation's instant (at most 30, `capped`), and when voted healed. */
  line: { confirmations: number[]; healedAt: number | null; capped: boolean };
  description: string | null;
  /** The pattern holding the pin (GR37, the opening's snapshot); `null` with none. */
  alsoPattern: { id: Id<'hazardRecurrence'>; seen: number; window: number } | null;
};

/** A Promotion candidates item's own facts: the row's, and what its inspector adds. */
export type PromotionItemFacts = PromotionRowFacts & {
  /** The winter the pin was reported in (*Last winter*). */
  season: Season;
  /** The pin's shape whole (`[lng, lat]` rings) and its author (*as Kate drew it*). */
  rings: [number, number][][];
  /** Every confirmation (at most 30, `capped`), with who made it. */
  confirmations: { at: number; by: CorpusPersonRef | null }[];
  confirmationsCapped: boolean;
  /** The nearest landmark to the pin (GR42); `null` with none. */
  nearLandmark: string | null;
};

/** A Promotion candidates row. PLACEHOLDER (S8, B01-7d): throws until S8 writes it. */
export async function promotionRowOf(_view: LaneViewContext): Promise<PromotionRowFacts> {
  throw new Error('PLACEHOLDER (S8, B01-7d): the Promotion candidates row is not written yet');
}

/** A Promotion candidates item. PLACEHOLDER (S8, B01-7d): throws until S8 writes it. */
export async function promotionItemOf(_view: LaneViewContext): Promise<PromotionItemFacts> {
  throw new Error('PLACEHOLDER (S8, B01-7d): the Promotion candidates item is not written yet');
}

/** What `listPage` asks of a decided tab: the season's tasks decided so, newest first. */
export type PromotionTabArgs = {
  tab: 'promoted' | 'leftHidden';
  cursor: string | null;
  endCursor: string | null;
  pageSize: number;
};

/**
 * One page of a decided tab's **tasks** (`by_season_lane_status`, `eq` on the season, lane and status,
 * filtered to the decision): the dispatcher builds each row (`rowOf`), as for any task page.
 */
export type PromotionTabTasks = {
  tasks: Doc<'corpusTasks'>[];
  isDone: boolean;
  continueCursor: string;
  splitCursor?: string;
  pageStatus?: string;
};

/** A decided tab's tasks. PLACEHOLDER (S8, B01-7d): throws until S8 writes it. */
export async function promotionTabTasks(
  _r: CorpusReader,
  _args: PromotionTabArgs,
): Promise<PromotionTabTasks> {
  throw new Error('PLACEHOLDER (S8, B01-7d): the Promotion candidates tabs are not written yet');
}
