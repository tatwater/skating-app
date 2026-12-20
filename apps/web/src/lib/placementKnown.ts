import { type PlacementIds, type PlacementKnown, placementKnownFor } from '@skating/core';
import { bodyOutlines } from './bodyOutlines';
import { lakeZones } from './lakeZones';
import { sheetTracks } from './sheetTracks';

/**
 * What this tab holds of a Report's lake and track right now (D478): the outline `useSheetBody`
 * recorded, the GPX points `sheetTracks` holds, the zone `lakeZones` holds. Read at the moment an
 * upload is built, so a piece still loading — a reload's restore, an outline in flight — is missing
 * here, and a track placement on a hidden put-in then goes without its coordinate.
 */
export function tabPlacementKnown(ids: PlacementIds): PlacementKnown {
  return placementKnownFor(ids, {
    outlines: bodyOutlines(),
    tracks: sheetTracks(),
    zones: lakeZones(),
  });
}
