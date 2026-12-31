import { faLocationCrosshairs } from '@fortawesome/sharp-light-svg-icons';
import {
  distanceToPolygonMeters,
  formatDistanceMiles,
  metersToFeet,
  type Projection,
  type Units,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import type * as maplibregl from 'maplibre-gl';
import { MapDock, MapScaleBar, MapZoom } from '@/components/kit/map-controls';
import { toast } from '@/components/kit/toast';
import { useUnits } from '@/lib/units';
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

/**
 * The instrument's own corner: how far a stretch of the map is on the ground, where the person is
 * standing, and the zoom pair. A shape is drawn to a size and at a place, so what draws it says how big
 * anything on it is and where they are on it.
 */
export function InstrumentDock({
  map,
  polygon,
  onMoved,
}: {
  map: maplibregl.Map | null;
  polygon: Polygon | MultiPolygon | null;
  /** The person moved the map from here, as surely as by hand. */
  onMoved?: () => void;
}) {
  // Redrawn as the map moves, which is when any of this changes.
  const projection = useMapProjection(map);
  const units = useUnits();
  const { here, finding, ask } = useHere({
    onFound: ({ coord }) => {
      if (map === null) return;
      if (polygon !== null && distanceToPolygonMeters(coord, polygon) > BY_THE_LAKE_M) {
        toast({ title: NOT_BY_THE_LAKE_WORDS });
        return;
      }
      onMoved?.();
      map.easeTo({
        center: [coord.lng, coord.lat],
        zoom: Math.max(map.getZoom(), HERE_ZOOM),
      });
    },
    onTrouble: (title) => toast({ title }),
  });
  if (map === null || projection === null || !(projection.pxPerMeter > 0)) return null;
  const zoom = map.getZoom();
  return (
    <>
      {here !== null ? <YouAreHere here={here} projection={projection} /> : null}
      {/* Clear of the credits in the corner under it, and over the compass ring: an arc that slid under
          the pointer as the map zoomed took the press. On a phone the scale has the other corner: beside
          the buttons it was over the ring's letters. */}
      <MapDock
        data-slot="instrument-dock"
        className="pointer-events-none bottom-[calc(var(--space-10)+var(--map-foot-room,0px))] z-(--z-tip) items-end max-md:left-(--space-2_5) max-md:justify-end"
      >
        <MapScaleBar
          dress="halo"
          metersPerPixel={1 / projection.pxPerMeter}
          units={units}
          format={(m) => scaleWords(m, units)}
          className="max-md:absolute max-md:-bottom-(--space-7) max-md:left-0 max-md:items-start"
        />
        <div className="pointer-events-auto flex flex-col gap-(--space-2)">
          <DockIconButton
            label="Your location"
            icon={faLocationCrosshairs}
            onClick={ask}
            busy={finding}
          />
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
            className="[&_button]:size-btn [&_button]:bg-map-plate"
          />
        </div>
      </MapDock>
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
