import {
  type AssignCandidate,
  assignCandidates,
  type PostSheet,
  selectedChips,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import { lakeZones } from './lakeZones';
import { sheetTracks } from './sheetTracks';

/**
 * The sheet's Reports as the photo rules see them, with everything this tab knows: the outlines it
 * was handed, the timed tracks it holds (`sheetTracks`), and the lakes' zones (`lakeZones`, D478).
 * One place, so every door that adds or moves a photo places it by the same knowledge. An end the
 * sheet guessed says so, and takes no photo from another lake (`endGuess`).
 */
export function sheetCandidates(
  post: PostSheet,
  outlines: Readonly<Record<string, Polygon | MultiPolygon | undefined>>,
): AssignCandidate[] {
  const guessed = new Set(
    post.reports.flatMap((r) =>
      selectedChips(r.sheet, 'endTime')[0]?.defaulted === true ? [r.id] : [],
    ),
  );
  return assignCandidates(post, outlines, sheetTracks(), lakeZones()).map((c) =>
    guessed.has(c.reportId) ? { ...c, endGuessed: true } : c,
  );
}
