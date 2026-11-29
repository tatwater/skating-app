/**
 * **Place names, served from its own table in the frame's shapes** (B01-7c, GR23): `corpusTasks`'
 * `listPage` and `item` dispatch the lane here, and this pages `corpusPlaceNames` — never a task row,
 * which no place name has — so the page reads one API: the same `endCursor` chain, the same row and
 * item unions (a `placeNames` variant each), the same `can` and lock.
 *
 * - **The page**: one of the lane's tabs (`CORPUS_PLACE_NAME_TABS` — *Open*, the default; *Placed*;
 *   *Dismissed*), most mentioned first or fewest (`by_status_messages`, either order), one
 *   `.paginate()`, People's `endCursor` chain. A search (`q`) is one bounded read over `search_name`
 *   within the tab (`scanBudgetSpent` past its bound). No decided tail under the open list: the
 *   board draws tabs.
 * - **The row and item**: the contract's facts; `can` from `lib/corpusRules/placeNames.ts`; the lock
 *   from the row's own `decidedByUserId` / `decidedAt`. The item's *Which lake* cards read each
 *   candidate whole, at most `MAX_CANDIDATES` (8) — Champlain among them is the proof's bound (GR25).
 *
 * The `?item=` ref is `placeName:<id>` (core's `placeNameRef`).
 *
 * PLACEHOLDER (S7, B01-7c): the seams' stub. The shapes are the contract's; the reads throw until S7
 * writes them.
 */

import type {
  CorpusListOrder,
  CorpusNameDismissReason,
  CorpusNameStatus,
  CorpusPlaceNameTab,
} from '@skating/core';
import type { Id } from '../../_generated/dataModel';
import type { CorpusCan } from '../corpusRules';
import type { CorpusDecidedState, CorpusPersonRef } from '../corpusTaskViews';
import type { CorpusReader } from './shared';

/**
 * A placed or dismissed name's lock facts, in the frame's lock shape (`CorpusDecidedState`): its
 * decision `placed` or `dismissed`, and the audit row that decided it — `null` for a decision with
 * none on record (the page draws the lock without an undo).
 */
export type PlaceNameDecidedState = Omit<CorpusDecidedState, 'decision' | 'actionId'> & {
  decision: 'placed' | 'dismissed';
  actionId: Id<'moderationActions'> | null;
};

/**
 * A Place names row (the frame's row for this lane: no task, no body). `can` and `decided` are the
 * frame's, as every lane's row carries them.
 */
export type PlaceNameRowView = {
  lane: 'placeNames';
  id: Id<'corpusPlaceNames'>;
  name: string;
  aliases: string[];
  states: string[];
  messages: number;
  skatedMessages: number;
  /** The lake it is on, and who set it: `setBy` `null` is the load's (*From the emails*). */
  lake: { id: Id<'waterBodies'>; label: string; setBy: CorpusPersonRef | null } | null;
  /** How many lakes the emails met it on (`candidateBodyIds`). */
  candidates: number;
  /** It already answers to landmarks on the map (GR28: *On N lakes* from the stored candidates). */
  alreadyNamed: boolean;
  status: CorpusNameStatus;
  can: CorpusCan;
  decided: PlaceNameDecidedState | null;
};

/** A Place names item: the row's facts, and what its inspector adds. */
export type PlaceNameItemView = PlaceNameRowView & {
  /** Each spelling with its email count (GR27); `suggested` on the one with strictly the most. */
  spellings: { value: string; emails: number; suggested: boolean }[];
  /** *Which lake*: each candidate, `suggested` on the lake the emails named (else none). */
  lakes: { id: Id<'waterBodies'>; name: string; states: string[]; suggested: boolean }[];
  /** A dismissed name's reason and note; `null` unless dismissed. */
  dismissed: { reason: CorpusNameDismissReason; note: string | null } | null;
};

/** What `listPage` asks of the lane. */
export type PlaceNamesPageArgs = {
  /** The tab; `open` is the default. */
  tab: CorpusPlaceNameTab;
  /** The search, already trimmed and floored (`''`: none). */
  q: string;
  /** By mentions: most first (`desc`, the default) or fewest. */
  order: CorpusListOrder;
  cursor: string | null;
  endCursor: string | null;
  pageSize: number;
};

/** One page of the lane, in `listPage`'s shape less `pending` (the dispatcher adds it). */
export type PlaceNamesPage = {
  rows: PlaceNameRowView[];
  isDone: boolean;
  continueCursor: string;
  splitCursor?: string;
  pageStatus?: string;
  scanBudgetSpent: boolean;
};

/** A page of Place names. PLACEHOLDER (S7, B01-7c): throws until S7 writes it. */
export async function placeNamesPage(
  _r: CorpusReader,
  _args: PlaceNamesPageArgs,
): Promise<PlaceNamesPage> {
  throw new Error('PLACEHOLDER (S7, B01-7c): the Place names page is not written yet');
}

/** One place name's item; `null` for no such row. PLACEHOLDER (S7, B01-7c): throws until S7 writes it. */
export async function placeNameItemOf(
  _r: CorpusReader,
  _id: Id<'corpusPlaceNames'>,
): Promise<PlaceNameItemView | null> {
  throw new Error('PLACEHOLDER (S7, B01-7c): the Place names item is not written yet');
}
