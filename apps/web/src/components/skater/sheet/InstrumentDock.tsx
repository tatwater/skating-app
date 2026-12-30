import { formatDistanceMiles, metersToFeet } from '@skating/core';
import type * as maplibregl from 'maplibre-gl';

import { MapDock, MapScaleBar, MapZoom } from '@/components/kit/map-controls';
import { useMapProjection } from './InstrumentOverlay';

/** A round distance as the bar writes it: feet to 500, then miles from a tenth. */
export const scaleWords = (meters: number): string =>
  metersToFeet(meters) < 510
    ? `${Math.round(metersToFeet(meters))} ft`
    : formatDistanceMiles(meters, meters < 1600 ? 1 : 0);

/**
 * The instrument's own corner: how far a stretch of the map is on the ground, and the zoom pair. A
 * shape is drawn to a size, so what draws it says how big anything on it is.
 */
export function InstrumentDock({ map }: { map: maplibregl.Map | null }) {
  // Redrawn as the map moves, which is when any of this changes.
  const projection = useMapProjection(map);
  if (map === null || projection === null || !(projection.pxPerMeter > 0)) return null;
  const zoom = map.getZoom();
  return (
    <MapDock
      data-slot="instrument-dock"
      className="pointer-events-none bottom-[calc(var(--space-7)+var(--map-foot-room,0px))] items-end *:pointer-events-auto"
    >
      <MapScaleBar dress="halo" metersPerPixel={1 / projection.pxPerMeter} format={scaleWords} />
      <MapZoom
        onZoomIn={() => map.zoomIn()}
        onZoomOut={() => map.zoomOut()}
        atMax={zoom >= map.getMaxZoom()}
        atMin={zoom <= map.getMinZoom()}
        className="[&_button]:size-btn [&_button]:bg-map-plate"
      />
    </MapDock>
  );
}
