/**
 * **The Chord re-fits lane's rows and items** (B01-7c, D324), behind `lib/corpusTaskViews.ts`' switch:
 * a chord bay its lake's moved shore re-derived — the re-fit held back (`kept`), applied unseen
 * (`refitted`), or the mouth gone stale — with the outline it didn't keep and the figures the side
 * table recorded (`subAreaRefits`, GR20). The task's body is the bay's lake; its subject, the bay.
 *
 * **Bounds** (GR25). A row serves the two bay outlines and both chords from rings simplified in core
 * to at most `REFIT_RING_MAX_POINTS` (200) each, never the lake's shore: a page reading each lake
 * whole would be unbounded. The item reads the lake once (as 7a's head map does), both outlines
 * whole, and each outline's contents by bounded reads on the lake, clipped in memory, each counted to
 * a cap (`capped`). A figure the side table didn't record reads `null`, never a guess; a review with
 * no side row reads `drawn`/`refit` `null` (*not recorded*).
 *
 * PLACEHOLDER (S6, B01-7c): the seams' stub. The shapes are the contract's; the builders throw until
 * S6 writes them — the writer files no re-fit task before then, so nothing reaches them.
 */

import type { RefitCause, RefitFacet, RefitOutcome, RefitRing } from '@skating/core';
import type { Id } from '../../_generated/dataModel';
import type { CorpusPersonRef } from '../corpusTaskViews';
import type { LaneViewContext } from './shared';

/** A point as the side table and the mouth store it. */
export type LatLngView = { lat: number; lng: number };

/** A chord's two ends: the mouth's line across the bay. */
export type ChordView = [LatLngView, LatLngView];

/** A count of what lies inside an outline, to a cap; `capped`: `count` is a floor. */
export type CappedCount = { count: number; capped: boolean };

/** What one outline holds (*The two outlines*): its acres, and the reports, landmarks and hazards inside it. */
export type OutlineHolds = {
  acres: number;
  reports: CappedCount;
  landmarks: CappedCount;
  hazards: CappedCount;
};

/** A Chord re-fits row's own facts (the frame adds the task, the lake as its body, `can` and the lock). */
export type RefitsRowFacts = {
  lane: 'chordRefits';
  /** The bay under review: the task's subject. */
  bay: { id: Id<'waterBodySubAreas'>; name: string };
  /** The bay's lake, as named (the task's body). */
  lake: string;
  outcome: RefitOutcome;
  /** *Re-fit held back* (`kept`) or *Re-fit applied unseen* (`refitted`, or a stale mouth). */
  facet: RefitFacet;
  /** The drawing's rings, simplified (GR25); `null`: not recorded. */
  drawn: RefitRing[] | null;
  /** The re-fit's rings, simplified; `null`: not recorded, or a stale mouth (no re-fit). */
  refit: RefitRing[] | null;
  /** The mouth as drawn and as re-snapped; `null` where not recorded. */
  chords: { drawn: ChordView | null; refit: ChordView | null };
  /** The re-fit's area over the drawing's; `null`: not recorded. */
  areaRatio: number | null;
  /** The two outlines' intersection over union, 0–1; `null`: not recorded. */
  overlap: number | null;
  /** What re-derived the bay, and when; `null`: a review with no side row. */
  cause: { kind: RefitCause; at: number; campaignId: string | null } | null;
  /** The review's age: when it was raised (the side row's `at`, else the task's filing). */
  since: number;
};

/** A Chord re-fits item's own facts: the row's, and what its inspector adds. */
export type RefitsItemFacts = RefitsRowFacts & {
  /** The drawing, whole; `null`: not recorded. */
  drawnOutline: RefitRing[] | null;
  /** The re-fit, whole; `null`: not recorded, or a stale mouth. */
  refitOutline: RefitRing[] | null;
  /** The lake's shore before the move, clipped near the bay (imports only); `null` where not recorded. */
  shoreBefore: RefitRing[] | null;
  /** How far the re-snapped mouth's farther end moved; `null` where not recorded. */
  mouthMoved: { meters: number; end: 'a' | 'b'; bearingDeg: number } | null;
  /** Who drew the bay, and when: the newest drawing's audit row, else the bay's own. */
  drew: { by: CorpusPersonRef | null; at: number };
  /** *The two outlines*: what each holds; `refit` `null` where there is no re-fit to weigh. */
  holds: { drawn: OutlineHolds; refit: OutlineHolds | null };
};

/** A Chord re-fits row. PLACEHOLDER (S6, B01-7c): throws until S6 writes it. */
export async function refitsRowOf(_view: LaneViewContext): Promise<RefitsRowFacts> {
  throw new Error('PLACEHOLDER (S6, B01-7c): the Chord re-fits row is not written yet');
}

/** A Chord re-fits item. PLACEHOLDER (S6, B01-7c): throws until S6 writes it. */
export async function refitsItemOf(_view: LaneViewContext): Promise<RefitsItemFacts> {
  throw new Error('PLACEHOLDER (S6, B01-7c): the Chord re-fits item is not written yet');
}
