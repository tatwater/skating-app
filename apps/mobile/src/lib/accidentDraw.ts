/**
 * **The section's ask for a spot, handed to the map** (D501). The report sheet is on its own tab, off
 * the map's provider, so the ask is a module note the map's hazard draw listens for, as a photo's
 * prefill is (`hazardPrefill`). It names the lake itself: nothing here waits for the lake to load, so
 * the spot can be drawn with no signal. The shape comes back through the open sheet's store.
 */

import {
  type HazardDraft,
  type HazardShape,
  type HazardType,
  type LatLng,
  pointDraftForType,
} from '@skating/core';
import { useSyncExternalStore } from 'react';

export interface AccidentAsk {
  /** The Report the spot is for. */
  reportId: string;
  waterBodyId?: string;
  /** What it will be filed as, which sets how the draw starts. */
  type: HazardType;
  /** The spot as it was drawn before, to move. */
  shape?: HazardShape;
}

let pending: AccidentAsk | null = null;
const listeners = new Set<() => void>();

function set(next: AccidentAsk | null): void {
  pending = next;
  for (const l of listeners) l();
}

export function askForSpot(ask: AccidentAsk): void {
  set(ask);
}

/** Take the pending ask, leaving none: one ask, one draw. */
export function takeAccidentAsk(): AccidentAsk | null {
  const taken = pending;
  if (taken !== null) set(null);
  return taken;
}

const read = () => pending;

export function useAccidentAsk(): AccidentAsk | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    read,
  );
}

/** What the draw opens with: the spot as it was, or an empty circle waiting for a tap. */
export function draftForAsk(ask: AccidentAsk): HazardDraft {
  const { shape } = ask;
  const at = ([lng, lat]: readonly number[]): LatLng => ({
    lat: lat as number,
    lng: lng as number,
  });
  const { geometry, radiusMeters, bufferMeters } = shape ?? {};
  if (geometry?.type === 'Point' && radiusMeters !== undefined)
    return { geometryKind: 'point_radius', coord: at(geometry.coordinates), radiusMeters };
  if (geometry?.type === 'LineString' && bufferMeters !== undefined)
    return { geometryKind: 'line', vertices: geometry.coordinates.map(at), bufferMeters };
  if (geometry?.type === 'Polygon' && bufferMeters !== undefined)
    // A stored ring ends where it began; the draw adds that end itself.
    return {
      geometryKind: 'polygon',
      vertices: (geometry.coordinates[0] ?? []).slice(0, -1).map(at),
      bufferMeters,
    };
  return pointDraftForType(ask.type);
}
