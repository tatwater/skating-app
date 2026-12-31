import {
  type AssignCandidate,
  assignCandidates,
  candidatesLookedUp,
  type PostSheet,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import { lakeZones } from './lakeZones';
import { sheetTracks } from './sheetTracks';

/**
 * The sheet's Reports as the photo rules see them, with everything this tab knows: the outlines it
 * was handed, the timed tracks it holds (`sheetTracks`), and the lakes' zones (`lakeZones`, D478).
 * One place, so every door that adds or moves a photo places it by the same knowledge.
 */
export function sheetCandidates(
  post: PostSheet,
  outlines: Readonly<Record<string, Polygon | MultiPolygon | undefined>>,
): AssignCandidate[] {
  return candidatesLookedUp(post, assignCandidates(post, outlines, sheetTracks(), lakeZones()));
}
