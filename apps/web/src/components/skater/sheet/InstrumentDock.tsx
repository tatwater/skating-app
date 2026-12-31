import { faArrowsToDot, faLocationCrosshairs } from '@fortawesome/sharp-light-svg-icons';
import {
  distanceToPolygonMeters,
  formatDistanceMiles,
  type LatLng,
  metersToFeet,
  type Projection,
  type Units,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import type * as maplibregl from 'maplibre-gl';
import { useMemo } from 'react';
import { MapScaleBar, MapZoom } from '@/components/kit/map-controls';
import { toast } from '@/components/kit/toast';
import { useUnits } from '@/lib/units';
import { useCoarsePointer } from '@/lib/useCoarsePointer';
import { DockIconButton } from '../map/MapDockControls';
import { stepZoom } from '../map/MapOverlay';
import { useMapProjection } from './InstrumentOverlay';
import { type Here, useHere } from './useHere';

/** A round distance as the bar writes it: feet to 500, then miles from a tenth; meters, then km. */
export const scaleWords = (meters: number, units: Units = 'us'): string => {
  if (units === 'metric') return meters < 1000 ? `${Math.round(meters)} m` : `${meters / 1000} km`;
  return metersToFeet(meters) < 510
    ? `${Math.round(metersToFeet(meters))} ft`
    : formatDistanceMiles(meters, meters < 1600 ? 1 : 0);
};

/** Further from the lake than this, the map stays on the lake and says so. */
const BY_THE_LAKE_M = 2000;

/** Close enough in to tell where on the lake they are, when the map goes to them. */
const HERE_ZOOM = 15;

export const NOT_BY_THE_LAKE_WORDS = 'You aren’t near this lake, so the map stayed put.';

/** On the box an instrument's map fills: what lies over the map goes by that box's own size. */
export const INSTRUMENT_BOX = '[container:instrument/size]';

/**
 * Keeps a bar along the map's top clear of the buttons in its corner: one column of them, or two in a box
 * too short for one.
 */
export const CLEAR_OF_THE_DOCK =
  'right-(--instrument-dock-room) pointer-coarse:max-md:right-(--instrument-dock-room) [--instrument-dock-room:calc(var(--size-btn)+var(--space-7))] [@container_instrument_(height<17rem)]:[--instrument-dock-room:calc(2*var(--size-btn)+var(--space-2)+var(--space-7))]';

/**
 * The instrument's own controls. The buttons are where the region map has its own, down from the top right:
 * the zoom pair, where the person is standing, and the whole lake again. How far a stretch of the map is on
 * the ground has the bottom left: a shape is drawn to a size, so what draws it says how big anything is.
 *
 * *Your location* is offered to someone who may be at the lake: known to be by it, or not known and on a
 * phone. A report is mostly written at home, where all it could say was that they aren't there.
 */
export function InstrumentDock({
  map,
  polygon,
  onMoved,
  onGoTo,
  onWholeLake,
}: {
  map: maplibregl.Map | null;
  polygon: Polygon | MultiPolygon | null;
  /** The person moved the map from here, as surely as by hand. */
  onMoved?: () => void;
  /** The map is about to go to where they are, which may be off the lake. */
  onGoTo?: (at: LatLng) => void;
  /** Puts the whole lake back in the pane. */
  onWholeLake?: () => void;
}) {
  // Redrawn as the map moves, which is when any of this changes.
  const projection = useMapProjection(map);
  const units = useUnits();
  const phone = useCoarsePointer();
  const byTheLake = (at: LatLng) =>
    polygon === null || distanceToPolygonMeters(at, polygon) <= BY_THE_LAKE_M;
  const { here, finding, ask } = useHere({
    onFound: ({ coord }) => {
      if (map === null) return;
      if (!byTheLake(coord)) {
        toast({ title: NOT_BY_THE_LAKE_WORDS });
        return;
      }
      onMoved?.();
      onGoTo?.(coord);
      map.easeTo({
        center: [coord.lng, coord.lat],
        zoom: Math.max(map.getZoom(), HERE_ZOOM),
      });
    },
    onTrouble: (title) => toast({ title }),
  });
  // Asked once a fix, not on every frame of a drag.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `byTheLake` is of the polygon alone.
  const canGoThere = useMemo(
    () => (here === null ? phone : byTheLake(here.coord)),
    [here, phone, polygon],
  );
  if (map === null || projection === null || !(projection.pxPerMeter > 0)) return null;
  const zoom = map.getZoom();
  return (
    <>
      {here !== null ? <YouAreHere here={here} projection={projection} /> : null}
      <MapScaleBar
        dress="halo"
        metersPerPixel={1 / projection.pxPerMeter}
        units={units}
        format={(m) => scaleWords(m, units)}
        className="absolute bottom-[calc(var(--space-3)+var(--map-foot-room,0px))] left-(--space-4) z-(--z-map-control) items-start max-md:left-(--space-2_5)"
      />
      {/* Over the compass ring: an arc that slid under the pointer as the map zoomed took the press. Side
          by side on a short map (a phone's hazard form): one column went over the credits' ⓘ. */}
      <div
        data-slot="instrument-dock"
        className="pointer-events-none absolute top-(--space-4) right-(--space-4) z-(--z-tip) flex flex-col items-end gap-(--space-2) max-md:top-(--space-2_5) max-md:right-(--space-2_5) [@container_instrument_(height<17rem)]:flex-row-reverse [@container_instrument_(height<17rem)]:items-start"
      >
        <MapZoom
          onZoomIn={() => {
            onMoved?.();
            stepZoom(map, 1);
          }}
          onZoomOut={() => {
            onMoved?.();
            stepZoom(map, -1);
          }}
          atMax={zoom >= map.getMaxZoom()}
          atMin={zoom <= map.getMinZoom()}
          className="pointer-events-auto [&_button]:size-btn [&_button]:bg-map-plate"
        />
        <div className="flex flex-col gap-(--space-2) *:pointer-events-auto empty:hidden">
          {canGoThere ? (
            <DockIconButton
              label="Your location"
              icon={faLocationCrosshairs}
              onClick={ask}
              busy={finding}
            />
          ) : null}
          {onWholeLake ? (
            <DockIconButton
              label="Show the whole lake"
              icon={faArrowsToDot}
              onClick={onWholeLake}
            />
          ) : null}
        </div>
      </div>
    </>
  );
}

/** A ring narrower than the dot says nothing of how sure it is. */
const DOT_PX = 14;

/**
 * Where they're standing: a dot, and round it how far off it may be. A press goes through it to the
 * map, so a tap on it marks the very spot.
 */
function YouAreHere({
  here: { coord, accuracyMeters },
  projection,
}: {
  here: Here;
  projection: Projection;
}) {
  const [x, y] = projection.toXY([coord.lng, coord.lat]);
  const within = accuracyMeters * projection.pxPerMeter * 2;
  const centered = { transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` };
  return (
    <div className="pointer-events-none absolute inset-0 z-(--z-plate) overflow-hidden">
      {within > DOT_PX ? (
        <span
          data-slot="here-within"
          aria-hidden="true"
          className="absolute top-0 left-0 rounded-full bg-fg/10 inset-ring inset-ring-fg/40"
          style={{ ...centered, width: within, height: within }}
        />
      ) : null}
      <span
        role="img"
        aria-label="You are here"
        data-slot="here"
        className="absolute top-0 left-0 size-3.5 rounded-full border-3 border-solid border-(--map-ground) bg-fg shadow-[0_0_0_1.5px_var(--fg)]"
        style={centered}
      />
    </div>
  );
}
