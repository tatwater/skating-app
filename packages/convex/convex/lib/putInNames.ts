/**
 * **What a launch is called, wherever the server says it** (D744): its own name, else the landmark it stands
 * at, else the side of its lake (core's `resolvePutInName`). The landmarks are read only for one nobody has
 * named, and once a lake in any one query.
 */

import { resolvePutInName } from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { liveLandmarksForBody } from './landmarkRows';

/** The landmarks one query has read so far, by lake. */
export type LaunchLandmarks = Map<Id<'waterBodies'>, Doc<'bodyLandmarks'>[]>;

/**
 * The most landmark rows one query reads to name launches. A page of cards can be of many lakes, and one
 * lake can have `MAX_LANDMARKS_PER_BODY`: past this the rest are called by their side of the lake.
 */
export const LAUNCH_LANDMARKS_READ = 3_000;

export async function launchNameOf(
  ctx: QueryCtx,
  putIn: Pick<Doc<'putIns'>, 'name' | 'coord' | 'waterBodyId'>,
  interiorPoint: { lat: number; lng: number } | undefined,
  read: LaunchLandmarks = new Map(),
): Promise<string | undefined> {
  const landmarks = putIn.name?.trim() ? [] : await launchLandmarks(ctx, putIn.waterBodyId, read);
  return resolvePutInName(putIn.name, putIn.coord, interiorPoint, landmarks);
}

/** A lake's landmarks for naming its launches: at most the cap past {@link LAUNCH_LANDMARKS_READ}. */
async function launchLandmarks(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  read: LaunchLandmarks,
): Promise<Doc<'bodyLandmarks'>[]> {
  const held = read.get(waterBodyId);
  if (held !== undefined) return held;
  const soFar = [...read.values()].reduce((sum, rows) => sum + rows.length, 0);
  if (soFar >= LAUNCH_LANDMARKS_READ) return [];
  const rows = await liveLandmarksForBody(ctx, waterBodyId);
  read.set(waterBodyId, rows);
  return rows;
}
