/**
 * **The Orphan bays lane's rows and items, and `bayParents`' view** (B01-7b, D321, D322, D323),
 * behind `lib/corpusTaskViews.ts`' switch: an orphan bay's best holder by share (`bayHolders`,
 * measured in Convex by a job), *Nothing we carry* where the best holds none of it (with how far off
 * it lies), and *not recorded* until measured against the bay's outline as it stands.
 *
 * **Bounds.** A row reads the best holder's library row (its name), never its body: a holder can be
 * a 1 MiB lake (GR5's lesson). An item reads each stored holder's library row (at most three).
 * `bayParents` is one bay's read: the candidates (`lib/bayHolders`, at most fourteen bodies read
 * whole), each measured, and only a candidate past the light checks and the floor asked the write's
 * whole rule (its bays and landmarks, the merge's weight) — the floor leaves few, since shares of
 * one bay seldom sum far past it — and only a candidate holding some of the bay read for its bays
 * (D323's fold).
 */

import {
  BAY_HOLDERS_KEPT,
  bayClipAreas,
  currentBayHolders,
  holderTouches,
  SCOPE_ALL,
} from '@skating/core';
import type { Doc, Id } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import { bayAreaSqM, bayCandidates, measureCandidates } from '../bayHolders';
import {
  existingBayOf,
  foldIntoRefusal,
  foldParentRefusal,
  mergeWeightOf,
} from '../corpusRules/bays';
import { bayVerbFrameRefusal } from '../corpusRules/baysFrame';
import { listedBaysOf } from '../requestDecisions';
import { ATTACHED_CAP, acresOf, type LaneViewContext } from './shared';

/** A body that holds some of the bay, by its share of the bay's area. */
export type BayHolderView = {
  id: Id<'waterBodies'>;
  /** As its library row names it; `''` for an unnamed body, or one the library no longer lists. */
  name: string;
  /** The share of the bay's area inside it, 0–1 (core's `coveredFraction`). */
  share: number;
  /** How far off it lies where it holds none of it, in meters; `null` where it overlaps. */
  offMeters: number | null;
  /**
   * It holds some of the bay, or its shore is within the corpus's touching rule (core's
   * `holderTouches`): a lake the orphan only touches takes it as a landmark (D329).
   */
  touching: boolean;
};

/** An Orphan bays row's own facts (the frame adds the task, the body, `can` and the lock). */
export type BaysRowFacts = {
  lane: 'orphanBays';
  /**
   * The best holder, measured: share above 0 is *Held most by …*; share 0 is *Nothing we carry*,
   * with how far off the nearest body lies. `null` when not measured yet, or when nothing we carry
   * lies within the bay's reach at all.
   */
  heldMostBy: BayHolderView | null;
  /** `false`: not measured yet against the outline as it stands (`notRecorded`), being measured. */
  measured: boolean;
};

/** An Orphan bays item's own facts: the row's, every holder, and the bay's own acres. */
export type BaysItemFacts = BaysRowFacts & {
  /** At most three, best first; `null` until measured. */
  holders: BayHolderView[] | null;
  outlineAcres: number;
};

/** `corpusBays.bayParents`: every body that could hold the bay, each answered as the write would. */
export type BayParentsView = {
  candidates: {
    id: Id<'waterBodies'>;
    name: string;
    acres: number | null;
    touching: boolean;
    share: number;
    keepsAcres: number;
    dropsAcres: number;
    reportsMoving: { count: number; capped: boolean };
    smallerThanBay: boolean;
    isBay: boolean;
    suggested: boolean;
    /** Each verb's refusal for this parent, or `null`: the write's own rule. */
    makeBay: string | null;
    bayToLandmark: string | null;
    /**
     * The fold's target (D323): the bay this parent already holds over the orphan, or of its name,
     * and the fold's refusal for it; both `null` where it holds none (or none of the orphan).
     */
    existingBay: { id: Id<'waterBodySubAreas'>; name: string } | null;
    foldIntoBay: string | null;
  }[];
  /** More candidates than the view names (at most twelve, by prominence). */
  capped: boolean;
};

/** A holder's name as its library row has it (one small read; never the holder's outline). */
async function holderName(ctx: QueryCtx, waterBodyId: Id<'waterBodies'>): Promise<string> {
  const row = await ctx.db
    .query('bodyLibraryRows')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId).eq('scope', SCOPE_ALL))
    .first();
  return row?.name ?? '';
}

/** The stored holders as views, best first; `null` until measured against the outline. */
async function holderViews(
  ctx: QueryCtx,
  body: Doc<'waterBodies'>,
  limit: number,
): Promise<BayHolderView[] | null> {
  const holders = currentBayHolders(body);
  if (holders === null) return null;
  const views: BayHolderView[] = [];
  for (const h of holders.slice(0, limit)) {
    views.push({
      id: h.waterBodyId,
      name: await holderName(ctx, h.waterBodyId),
      share: h.share,
      offMeters: h.offMeters ?? null,
      touching: holderTouches(h),
    });
  }
  return views;
}

/** An Orphan bays row: the best holder, read by its library row. */
export async function baysRowOf(view: LaneViewContext): Promise<BaysRowFacts> {
  const holders = await holderViews(view.r.ctx, view.body, 1);
  return { lane: 'orphanBays', heldMostBy: holders?.[0] ?? null, measured: holders !== null };
}

/**
 * An Orphan bays item: the stored holders, best first, at most {@link BAY_HOLDERS_KEPT} (the measure
 * keeps no more, and the contract says three — capped here too, so a longer stored list from drift
 * never widens the item), and the bay's own acres.
 */
export async function baysItemOf(view: LaneViewContext): Promise<BaysItemFacts> {
  const holders = await holderViews(view.r.ctx, view.body, BAY_HOLDERS_KEPT);
  return {
    lane: 'orphanBays',
    heldMostBy: holders?.[0] ?? null,
    measured: holders !== null,
    holders,
    outlineAcres: acresOf(bayAreaSqM(view.body)) ?? 0,
  };
}

/** The bay's reports, counted to the cap: every fold moves them to the lake. */
async function reportsOf(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
): Promise<{ count: number; capped: boolean }> {
  const rows = await ctx.db
    .query('reports')
    .withIndex('by_water_body_skate_end_time', (q) => q.eq('waterBodyId', waterBodyId))
    .take(ATTACHED_CAP + 1);
  return { count: Math.min(rows.length, ATTACHED_CAP), capped: rows.length > ATTACHED_CAP };
}

/**
 * **Every body that could hold the bay, each answered as the write would answer it** — the
 * candidates in prominence order, each with its share, its clip's acres, and each verb's refusal by
 * the write's own rule (the capability and the lock first, then the parent's). The best share above
 * 0 is *Suggested*; with none, the nearest lake it touches (D329).
 */
export async function bayParentsOf(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  task: Doc<'corpusTasks'>,
  bay: Doc<'waterBodies'> | null,
): Promise<BayParentsView> {
  if (bay === null) return { candidates: [], capped: false };
  const { candidates, capped } = await bayCandidates(ctx, bay);
  // The read draws *touching*, never a distance: none measured edge to edge past touching.
  const measured = measureCandidates(bay, candidates, 0);
  const area = bayAreaSqM(bay);
  const reportsMoving = await reportsOf(ctx, bay._id);
  const holding = measured.reduce<number>(
    (top, m, i) => (m.share > 0 && (top < 0 || m.share > (measured[top]?.share ?? 0)) ? i : top),
    -1,
  );
  // None holding any of it: the nearest lake it touches is suggested, for a landmark on its shore
  // (D329).
  const best =
    holding >= 0
      ? holding
      : measured.reduce<number>(
          (top, m, i) =>
            m.touching &&
            (top < 0 || (m.offMeters ?? 0) < (measured[top]?.offMeters ?? Number.POSITIVE_INFINITY))
              ? i
              : top,
          -1,
        );
  const frame = {
    makeBay: await bayVerbFrameRefusal(ctx, viewer, task, bay, 'makeBay'),
    bayToLandmark: await bayVerbFrameRefusal(ctx, viewer, task, bay, 'bayToLandmark'),
    foldIntoBay: await bayVerbFrameRefusal(ctx, viewer, task, bay, 'foldIntoBay'),
  };
  const out: BayParentsView['candidates'] = [];
  for (const [i, m] of measured.entries()) {
    const parent = m.body;
    // One read of the pair's weight for all three verbs.
    const weight = mergeWeightOf(ctx, bay, parent);
    const ask = { bay, parent, measure: m, taskId: task._id, weight };
    const clip = bayClipAreas(m.share, area);
    let existingBay: BayParentsView['candidates'][number]['existingBay'] = null;
    let foldIntoBay: string | null = null;
    if (m.share > 0) {
      const parentBays = await listedBaysOf(ctx, parent._id);
      const existing = existingBayOf(bay, parentBays);
      if (existing !== null) {
        existingBay = { id: existing._id, name: existing.name };
        foldIntoBay =
          frame.foldIntoBay ??
          (await foldIntoRefusal(ctx, viewer, {
            bay,
            existing,
            parent,
            share: m.share,
            parentBays,
            weight,
          }));
      }
    }
    out.push({
      id: parent._id,
      name: parent.name,
      acres: acresOf(parent.surfaceAreaSqM),
      touching: m.touching,
      share: m.share,
      keepsAcres: acresOf(clip.keepsSqM) ?? 0,
      dropsAcres: acresOf(clip.dropsSqM) ?? 0,
      reportsMoving,
      smallerThanBay: (parent.surfaceAreaSqM ?? 0) < area,
      isBay: parent.type === 'bay',
      suggested: i === best,
      makeBay: frame.makeBay ?? (await foldParentRefusal(ctx, viewer, { ...ask, verb: 'makeBay' })),
      bayToLandmark:
        frame.bayToLandmark ??
        (await foldParentRefusal(ctx, viewer, { ...ask, verb: 'bayToLandmark' })),
      existingBay,
      foldIntoBay,
    });
  }
  return { candidates: out, capped };
}
