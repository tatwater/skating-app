import { useSyncExternalStore } from 'react';

/**
 * The IANA zone of every lake the sheet has read (D478): what a photo's zone-less capture time is
 * read in to place it along a Report's track. `useSheetBody` records one when `waterBodies.get`
 * answers with it (the newest weather row of the lake's cell carries it); the sheet places a waiting
 * photo when one arrives. A module store keyed by water body id, like `bodyOutlines`, because a
 * zone outlives any one tab of the sheet.
 */
const zones: Record<string, string> = {};
const listeners = new Set<() => void>();
let snapshot: Readonly<Record<string, string>> = { ...zones };

export function recordLakeZone(waterBodyId: string, timeZone: string): void {
  if (zones[waterBodyId] === timeZone) return;
  zones[waterBodyId] = timeZone;
  snapshot = { ...zones };
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
const get = () => snapshot;

/** Every recorded zone, by lake — for a read inside an update, outside React. */
export function lakeZones(): Readonly<Record<string, string>> {
  return snapshot;
}

/** Every recorded zone, by lake. */
export function useLakeZones(): Readonly<Record<string, string>> {
  return useSyncExternalStore(subscribe, get, get);
}

/** Test seam. */
export function resetLakeZonesForTests(): void {
  for (const k of Object.keys(zones)) delete zones[k];
  snapshot = { ...zones };
}
