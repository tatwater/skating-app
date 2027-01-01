import { type LatLng, type SectorFrame, sectorFrame } from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import { useMemo } from 'react';

/**
 * How to work out which part of the lake a spot is in, for one with no named place to go by: done the first
 * time it's asked for, and once. The lake is the server's own object, the same one until the lake changes.
 */
export function useLakeSides(
  lake: { polygon?: unknown; interiorPoint?: unknown } | null | undefined,
): () => SectorFrame | null {
  return useMemo(() => {
    let sides: SectorFrame | null | undefined;
    return () => {
      // An outline with no sides to it is `null`, and isn't gone over again.
      if (sides === undefined)
        sides = lake?.polygon
          ? sectorFrame(
              lake.polygon as Polygon | MultiPolygon,
              (lake.interiorPoint ?? undefined) as LatLng | undefined,
            )
          : null;
      return sides;
    };
  }, [lake]);
}
