/**
 * **Known features, served from its own table in the frame's shapes** (B01-7d, GR44 — 7c's GR23 rule,
 * copied): `corpusTasks`' `listPage` and `item` dispatch the lane here, and this pages `bodyFeatures`
 * — never a task row, which no feature has — so the page reads one API: the same `endCursor` chain,
 * the same row and item unions (a `knownFeatures` variant each), the same `can` and lock shape.
 *
 * - **The page**: *On the map* (`active`, the default) or *Demoted*, newest first through
 *   `by_active_created` (`eq` on `active`), one `.paginate()`; *By body* narrows to one lake
 *   (`by_water_body_active`); a search is one bounded read. *Filter ▾* is owed (as 7a's Co14).
 * - **The counts**: features on the map, and the lakes they sit on, each read to at most 1,001 active
 *   rows (*1,000+*).
 * - **The row and item**: the contract's facts. **No name is stored**: a card's title is its
 *   sub-area's name, else its lake's (a board difference; a name field is a later call). The
 *   thumbnail is the feature's own shape, never the lake's shore. Its source: *From a pattern · 3 of 4
 *   winters* (`hazardRecurrence.by_promoted` `eq` the feature), *From a pin · Jan 2026*
 *   (`promotedFromHazardId`), or *Drawn by …* (neither). The item adds *Where it came from* (the
 *   promote row by `by_target`), *Since then* (pins that joined its pattern after the promotion,
 *   `memberReportedAt`, GR41) and *Shown with it* (the note).
 *
 * A known feature is drawn every winter until someone demotes it — never a promise about the ice
 * (GR50, D3). The `?item=` ref is `feature:<id>` (core's `featureRef`).
 *
 * PLACEHOLDER (S9, B01-7d): the seams' stub. The shapes are the contract's; the reads throw until S9
 * writes them, and the sidebar's count reads none (the lane is out of the sidebar until then, D300).
 */

import type { BodyFeatureType } from '@skating/core';
import type { Id } from '../../_generated/dataModel';
import type { CorpusCan } from '../corpusRules';
import type { CorpusPersonRef } from '../corpusTaskViews';
import type { CorpusReader, ThumbRing } from './shared';

/** Known features' tabs: *On the map* (the default) and *Demoted*. */
export type KnownFeaturesTab = 'onMap' | 'demoted';

/** Where a feature came from (*From a pattern*, *From a pin*, *Drawn by*). */
export type KnownFeatureSource =
  | { kind: 'pattern'; seen: number; window: number }
  | { kind: 'pin'; at: number }
  | { kind: 'drawn'; by: CorpusPersonRef | null; at: number };

/**
 * A Known features row (the frame's row for this lane: no task, no body). `can` holds *Demote* on a
 * feature on the map and *Reactivate* on a demoted one; never a lock (`decided: null`): a demote is a
 * state of the row, read from its own fields.
 */
export type KnownFeatureRowView = {
  lane: 'knownFeatures';
  feature: Id<'bodyFeatures'>;
  /** The sub-area's name, else the lake's (no name is stored, GR44). */
  title: string;
  lake: string;
  type: BodyFeatureType;
  thumb: ThumbRing[];
  source: KnownFeatureSource;
  active: boolean;
  demotedAt: number | null;
  can: CorpusCan;
  decided: null;
};

/** A Known features item: the row's facts, and what its inspector adds. */
export type KnownFeatureItemView = KnownFeatureRowView & {
  body: { id: Id<'waterBodies'>; name: string };
  /** The shape whole (`[lng, lat]` rings). */
  rings: [number, number][][];
  /** On the map since. */
  createdAt: number;
  /** *Promoted by Sarah · 28 Oct 2025 · "reason"*: the promote row; `null` for a drawn feature. */
  promoted: { by: CorpusPersonRef | null; at: number; reason: string | null } | null;
  /** *Since then*: pins that joined its pattern after the promotion; `null` with no pattern or dates. */
  since: { pins: number } | null;
  /** *Shown with it*: the note skaters see. */
  note: string | null;
  /** Who demoted it, when; `null` while on the map. */
  demoted: { by: CorpusPersonRef | null; at: number } | null;
  /** Whether the demote would send its pattern back to Recurrence (this season's pass, GR49). */
  patternInPass: boolean;
};

/** What `listPage` asks of the lane. */
export type KnownFeaturesPageArgs = {
  tab: KnownFeaturesTab;
  /** *By body*: one lake, or every lake (`null`). */
  body: Id<'waterBodies'> | null;
  /** The search, already trimmed and floored (`''`: none). */
  q: string;
  cursor: string | null;
  endCursor: string | null;
  pageSize: number;
};

/** One page of the lane, in `listPage`'s shape less `pending` (the dispatcher adds it). */
export type KnownFeaturesPage = {
  rows: KnownFeatureRowView[];
  isDone: boolean;
  continueCursor: string;
  splitCursor?: string;
  pageStatus?: string;
  scanBudgetSpent: boolean;
};

/** A page of Known features. PLACEHOLDER (S9, B01-7d): throws until S9 writes it. */
export async function knownFeaturesPage(
  _r: CorpusReader,
  _args: KnownFeaturesPageArgs,
): Promise<KnownFeaturesPage> {
  throw new Error('PLACEHOLDER (S9, B01-7d): the Known features page is not written yet');
}

/** One feature's item; `null` for no such row. PLACEHOLDER (S9, B01-7d): throws until S9 writes it. */
export async function knownFeatureItemOf(
  _r: CorpusReader,
  _id: Id<'bodyFeatures'>,
): Promise<KnownFeatureItemView | null> {
  throw new Error('PLACEHOLDER (S9, B01-7d): the Known features item is not written yet');
}

/**
 * The sidebar's count: features on the map, read to at most 1,001 rows (`capped` past 1,000). A record,
 * not a queue: the web adds it to no open total.
 *
 * PLACEHOLDER (S9, B01-7d): reads nothing and answers 0 until S9 writes it — the lane is out of the
 * sidebar until then (D300), so no one sees the figure; never throws, since every lane's counts ride
 * on the same read.
 */
export async function knownFeaturesCount(
  _r: CorpusReader,
): Promise<{ open: number; capped: boolean }> {
  return { open: 0, capped: false };
}
