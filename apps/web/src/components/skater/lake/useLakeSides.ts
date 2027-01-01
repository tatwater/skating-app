import { type HazardPlace, type LatLng, type SectorFrame, sectorFrame } from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import { useMemo } from 'react';

/** Nothing named on the lake says where it is, so the part of the lake has to. */
export const unplaced = ({ placeLine, fromLandmark }: HazardPlace): boolean =>
  placeLine === undefined && fromLandmark === undefined;

/**
 * Which part of the lake a spot is in, for one with no named place to go by; `null` until it's `wanted`. The
 * lake is the server's own object, which is the same one until the lake changes.
 */
export function useLakeSides(
  lake: { polygon?: unknown; interiorPoint?: unknown } | null | undefined,
  wanted: boolean,
): SectorFrame | null {
  const body = wanted && lake?.polygon ? lake : null;
  return useMemo(
    () =>
      body === null
        ? null
        : sectorFrame(
            body.polygon as Polygon | MultiPolygon,
            (body.interiorPoint ?? undefined) as LatLng | undefined,
          ),
    [body],
  );
}
