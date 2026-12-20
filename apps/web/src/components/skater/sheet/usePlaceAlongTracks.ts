import { assignCandidates, placeAlongTracks, type SheetReport } from '@skating/core';
import { useEffect } from 'react';
import { useBodyOutlines } from '@/lib/bodyOutlines';
import { useLakeZones } from '@/lib/lakeZones';
import { updateSheet } from '@/lib/sheetStore';
import { useSheetTracks } from '@/lib/sheetTracks';

/**
 * Keeps the Reports' photos in line with what this tab knows (D478, `placeAlongTracks`): a photo is
 * placed along its Report's track once the track (a GPX import, a reload's restore), the lake's
 * outline or the lake's zone is here; a photo the track placed comes off the stretch a hidden
 * put-in trims, and goes back when the put-in is shown; and a photo placed by hand and moved to a
 * lake whose outline was still loading is placed once it loads, when it is on that water. Runs on
 * every change to the Reports and returns the same sheet when nothing moves. Not quiet: a
 * coordinate that will be published is the author's to see before any resend goes out by itself.
 */
export function usePlaceAlongTracks(reports: readonly SheetReport[]): void {
  const outlines = useBodyOutlines();
  const tracks = useSheetTracks();
  const zones = useLakeZones();
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the Reports; the update reads the sheet as it stands.
  useEffect(() => {
    updateSheet((p) => placeAlongTracks(p, assignCandidates(p, outlines, tracks, zones)));
  }, [outlines, tracks, zones, reports]);
}
