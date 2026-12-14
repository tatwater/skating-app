/**
 * **An orphan bay's candidates and holders, read and measured in Convex** (B01-7b, D322, GR9): the
 * one read of the bodies that could hold a bay, and the one measure of each (core's
 * `measureBayCandidate`), shared by the job that stores the best three (`corpusTaskJobs:measureBay`),
 * the read that lists every candidate (`corpusBays.bayParents`) and the writes that make a bay of one.
 *
 * **Bounded.** The candidates are the listed bodies whose box meets the bay's box grown by the bay's
 * own diagonal — read from the geo index (`lib/geoNear.ts`, Ma214), as `listedBodiesNearCoord`
 * reads with `marginMeters`: the box tested on each index row, then at most
 * {@link BAY_CANDIDATES_SHOWN} of the bodies that meet it by prominence (the map's `minVisibleZoom`,
 * one small cell row each), plus the bay itself and one more to know there were more. Only those are
 * read whole (Convex has no projection), so the read is at most fourteen documents of at most 1 MiB:
 * inside a transaction's 16 MiB however large the lakes around the bay are, and the time is measured
 * by the proof (B01-7b, the fold proved).
 *
 * Never inside an import batch: a clip a bay is the import's to avoid (D322). Nothing here says or
 * implies anything about the ice (D3).
 */

import {
  BAY_CANDIDATES_SHOWN,
  BAY_HOLDERS_KEPT,
  type BayCandidateMeasure,
  bayMeasureOwed,
  bayOutlineFingerprint,
  expandBBox,
  haversineMeters,
  measureBayCandidates,
  rankBayHolders,
  standingOf,
  surfaceAreaSqM,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { syncBodyTasks } from './corpusTasks';
import { listedBodiesMeetingBox, NEAR_BAY_BUDGET } from './geoNear';

/** Bodies the candidate read hydrates at most: the shown ones, the bay itself, and one past. */
export const BAY_CANDIDATE_READ = BAY_CANDIDATES_SHOWN + 2;

/** A body's outline as the geometry reads it. */
export const outlineOf = (body: Pick<Doc<'waterBodies'>, 'polygon'>) =>
  body.polygon as unknown as Polygon | MultiPolygon;

/**
 * The box the candidates are read in: the bay's own, grown on every side by its diagonal — a lake
 * holding any of the bay meets the bay's box, and one a diagonal away is as far off as the board's
 * *Nothing we carry · 40 m off* ever needs to say.
 */
export function bayCandidateBox(bay: Pick<Doc<'waterBodies'>, 'bbox'>) {
  const b = bay.bbox;
  const diagonal = haversineMeters(
    { lat: b.minLat, lng: b.minLng },
    { lat: b.maxLat, lng: b.maxLng },
  );
  return expandBBox(b, diagonal);
}

/**
 * **The bodies that could hold `bay`**, by prominence: listed, neither removed nor the bay itself, at
 * most {@link BAY_CANDIDATES_SHOWN}; `capped` when the read found more (or stopped at its bound).
 */
export async function bayCandidates(
  ctx: QueryCtx,
  bay: Doc<'waterBodies'>,
): Promise<{ candidates: Doc<'waterBodies'>[]; capped: boolean }> {
  const { byId, truncated } = await listedBodiesMeetingBox(ctx, bayCandidateBox(bay), {
    limit: BAY_CANDIDATE_READ,
    budget: NEAR_BAY_BUDGET,
  });
  const others = [...byId.values()].filter(
    (b) =>
      b._id !== bay._id && b.mergedIntoId === undefined && standingOf(b).standing !== 'removed',
  );
  // `truncated` whenever more met than were read, or a bound cut the read: a full read that then
  // loses two to the filter (the bay itself; a removed body, which is still listed) has no spare
  // past the twelve shown, so only the read's own flag can say more are there.
  return {
    candidates: others.slice(0, BAY_CANDIDATES_SHOWN),
    capped: others.length > BAY_CANDIDATES_SHOWN || truncated,
  };
}

/** One candidate measured: the body, and how it holds the bay. */
export type MeasuredCandidate = { body: Doc<'waterBodies'> } & BayCandidateMeasure;

/**
 * Each candidate's hold on the bay (core's `measureBayCandidates`), in the order given: every share,
 * and the distance edge to edge for the `exactNearest` nearest holding none (the job stores three) and
 * for any within touching; the rest keep their boxes' gap as a floor.
 */
export function measureCandidates(
  bay: Doc<'waterBodies'>,
  candidates: readonly Doc<'waterBodies'>[],
  exactNearest: number,
): MeasuredCandidate[] {
  return measureBayCandidates(
    outlineOf(bay),
    candidates.map((body) => ({ ref: body, polygon: outlineOf(body) })),
    exactNearest,
  ).map(({ ref, ...m }) => ({ body: ref, ...m }));
}

/** The bay's own area as its outline measures it, the one the shares are fractions of. */
export function bayAreaSqM(bay: Pick<Doc<'waterBodies'>, 'polygon' | 'surfaceAreaSqM'>): number {
  return bay.surfaceAreaSqM ?? surfaceAreaSqM(outlineOf(bay));
}

/** The holders as stored: the best {@link rankBayHolders} keeps, ids and figures only. */
export function holdersToStore(
  measured: readonly MeasuredCandidate[],
): NonNullable<Doc<'waterBodies'>['bayHolders']> {
  return rankBayHolders(measured).map((m) => ({
    waterBodyId: m.body._id,
    share: m.share,
    ...(m.offMeters !== null ? { offMeters: m.offMeters } : {}),
  }));
}

/** What one measure did. */
export type MeasureBayOutcome =
  | { measured: true; holders: number; candidates: number; capped: boolean }
  | { measured: false; why: 'gone' | 'notOrphan' | 'current' };

/**
 * **Measure one orphan bay's holders and store them**, with the outline they were measured against,
 * then re-sync its task (its facet moves out of *not recorded*). Skipped — nothing written — for a
 * body gone, merged or removed, one no longer carrying `bay-without-parent`, and one already measured
 * against its outline as it stands (unless `force`: a campaign may have moved a holder's outline).
 */
export async function measureBayImpl(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  opts: { force?: boolean } = {},
): Promise<MeasureBayOutcome> {
  const bay = await ctx.db.get(waterBodyId);
  if (bay === null || bay.mergedIntoId !== undefined || bay.removedAt !== undefined) {
    return { measured: false, why: 'gone' };
  }
  if (!(bay.reviewReasons ?? []).includes('bay-without-parent')) {
    return { measured: false, why: 'notOrphan' };
  }
  if (opts.force !== true && !bayMeasureOwed(bay)) return { measured: false, why: 'current' };
  const { candidates, capped } = await bayCandidates(ctx, bay);
  const bayHolders = holdersToStore(measureCandidates(bay, candidates, BAY_HOLDERS_KEPT));
  const bayHoldersFor = bayOutlineFingerprint(bay) ?? undefined;
  await ctx.db.patch(bay._id, { bayHolders, bayHoldersFor });
  // The task's facet reads the holders: *Partly inside* or *Outside everything* from here.
  await syncBodyTasks(ctx, bay._id);
  return { measured: true, holders: bayHolders.length, candidates: candidates.length, capped };
}
