import { assignCandidates, placeAlongTracks, type SheetReport } from '@skating/core';
import { useEffect } from 'react';
import { useBodyOutlines } from '@/lib/bodyOutlines';
import { updateSheet } from '@/lib/sheetStore';
import { useSheetTracks } from '@/lib/sheetTracks';

/**
 * A Report's unplaced photos are placed along its track once the track, or the lake's outline, is
 * here (D478) — a GPX file imported after the photos were added — and a photo placed by hand and
 * moved to a lake whose outline was still loading is placed once it loads, when it is on that
 * water (`placeAlongTracks`). Runs on every change to the Reports and returns the same sheet when
 * nothing moves. Not quiet: a coordinate that will be published is the author's to see before any
 * resend goes out by itself.
 */
export function usePlaceAlongTracks(reports: readonly SheetReport[]): void {
  const outlines = useBodyOutlines();
  const tracks = useSheetTracks();
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the Reports; the update reads the sheet as it stands.
  useEffect(() => {
    updateSheet((p) => placeAlongTracks(p, assignCandidates(p, outlines, tracks)));
  }, [outlines, tracks, reports]);
}
