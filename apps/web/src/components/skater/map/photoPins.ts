import { haversineMeters } from '@skating/core';

import type { MapOverlay } from './mapSpec';

/** A report's photo, where it was taken: its number, as the report numbers it. */
export interface PhotoPinModel {
  id: string;
  n: number;
  lng: number;
  lat: number;
  /** The numbers of the others on this very spot: the lowest is on top, and the viewer's arrows reach the rest. */
  also: readonly number[];
}

/** Nearer than this, no zoom parts two pins: a phone takes a few photos without moving its feet. */
const SAME_SPOT_M = 5;

/** The pins of what a view draws (`photosOverlay`). */
export function photoPinsOf(overlay: MapOverlay | null): PhotoPinModel[] {
  const pins = (overlay?.data.features ?? []).flatMap(({ geometry, properties }) => {
    if (geometry.type !== 'Point') return [];
    const [lng = 0, lat = 0] = geometry.coordinates;
    return [{ id: String(properties?.photoId), n: Number(properties?.n), lng, lat }];
  });
  return pins.map((pin) => ({
    ...pin,
    also: pins
      .filter((other) => other !== pin && haversineMeters(pin, other) <= SAME_SPOT_M)
      .map((other) => other.n),
  }));
}
