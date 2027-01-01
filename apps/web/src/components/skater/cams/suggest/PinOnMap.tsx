import type { LatLng } from '@skating/core';
import { DEFAULT_VIEW_WIDTH_DEG } from '@skating/core';
import { type CSSProperties, type SyntheticEvent, useId, useMemo } from 'react';

import { MapHandle } from '@/components/kit/map-handle';
import { CamMark } from '@/components/kit/map-marks';
import { along, bearingOnScreen, useHold, wholeBearing } from '@/lib/mapHold';
import type { Point } from '@/lib/mapSurface';
import { useSkaterMapStore } from '@/stores/skaterMapStore';
import { MapOverlay } from '../../map/MapOverlay';
import { lakeMapSpec, type MapSpec } from '../../map/mapSpec';
import { useMapInstance, useMapSpec } from '../../map/useMapSpec';
import { type OverlayMap, useMapProjection } from '../../sheet/InstrumentOverlay';
import { SUGGEST } from './suggestWords';

/** Where somebody says the camera is. `null` is a part they've left to us. */
export interface SuggestedPlace {
  point: LatLng | null;
  bearingDeg: number | null;
}

interface PinProps {
  place: SuggestedPlace;
  /** Where the pin waits until it's moved. */
  start: LatLng;
  onPlace: (patch: Partial<SuggestedPlace>) => void;
}

/** The lake's own map while the form is open, with a press on it putting the pin there. */
function pinSpec(view: MapSpec): MapSpec {
  return {
    ...view,
    id: 'suggest-cam',
    interactions: { ...view.interactions, select: false, requestLake: false, click: 'capture' },
  };
}

/** A press on a handle is the map's: React would send it up to the sheet, which takes a drag as its own. */
const hold = (event: SyntheticEvent) => event.stopPropagation();

/** The pin and the way it looks, over the lake's map. Draws nothing until there's a map. */
export function PinOnMap({ waterBodyId, ...pin }: PinProps & { waterBodyId: string }) {
  const view = useSkaterMapStore((s) => s.specs.view);
  const spec = useMemo(() => pinSpec(view ?? lakeMapSpec(waterBodyId)), [view, waterBodyId]);
  useMapSpec(spec, {
    slot: 'flow',
    onCapture: ({ lat, lng }) => pin.onPlace({ point: { lat, lng } }),
  });
  const { map, loaded } = useMapInstance();
  if (map === null || !loaded) return null;
  return (
    <MapOverlay map={map}>
      <PinHandles map={map} {...pin} />
    </MapOverlay>
  );
}

const WHITE = { '--handle': 'var(--fg)' } as CSSProperties;
/** How far the wedge reaches, px: one size at any zoom, so its handle is always to hand. */
const WEDGE_PX = { wide: 118, phone: 80 };
/** What the tip takes beside its handle, px: past the map's edge it goes on the other side. */
const TIP_ROOM = 130;

export function PinHandles({ map, place, start, onPlace }: PinProps & { map: OverlayMap }) {
  const projection = useMapProjection(map);
  const hint = useId();
  const point = place.point ?? start;
  const facing = place.bearingDeg ?? 0;
  const [x, y] = projection?.toXY([point.lng, point.lat]) ?? [0, 0];
  const pin: Point = { x, y };

  const put = (to: Point) => {
    const at = projection?.fromXY([to.x, to.y]);
    if (at !== undefined) onPlace({ point: { lng: at[0], lat: at[1] } });
  };
  const look = (deg: number) => onPlace({ bearingDeg: wholeBearing(deg) });
  const move = useHold(put, (dx, dy, far) => {
    const step = far ? 20 : 2;
    put({ x: pin.x + dx * step, y: pin.y + dy * step });
  });
  const turn = useHold(
    (to) => look(bearingOnScreen(pin, to)),
    (dx, dy, far) => look(facing + (dx - dy) * (far ? 15 : 1)),
  );
  if (projection === null) return null;

  // A phone's sheet leaves a strip of map, so there the handle stands nearer.
  const reach = projection.width < 600 ? WEDGE_PX.phone : WEDGE_PX.wide;
  const turnAt = along(pin, facing, reach);
  const arc = Array.from({ length: 13 }, (_, i) =>
    along(pin, facing + DEFAULT_VIEW_WIDTH_DEG * (i / 12 - 0.5), reach),
  );
  const tipBefore = turnAt.x + TIP_ROOM > projection.width;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields; these are places on a map
    <div
      role="group"
      aria-label={SUGGEST.where}
      // The map leaves this slot's handles their own presses (`MapOverlay`).
      data-slot="drawing-editor"
      onPointerDown={hold}
      onPointerMove={hold}
      onPointerUp={hold}
      onPointerCancel={hold}
      onTouchStart={hold}
      onTouchMove={hold}
      onTouchEnd={hold}
      className="pointer-events-none absolute inset-0 z-(--z-map-control) overflow-hidden *:pointer-events-auto"
    >
      <p id={hint} hidden>
        {SUGGEST.keys}
      </p>
      <svg
        aria-hidden="true"
        width={projection.width}
        height={projection.height}
        className="pointer-events-none! absolute top-0 left-0"
      >
        <polygon
          data-slot="cam-wedge"
          points={[pin, ...arc].map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
          strokeWidth={1.5}
          className="fill-fg/35 stroke-fg"
        />
      </svg>
      <MapHandle
        kind="target"
        aria-label={`${SUGGEST.turn}, ${facing}°`}
        aria-describedby={hint}
        style={WHITE}
        {...turn(turnAt)}
      />
      {place.bearingDeg === null && (
        <span
          aria-hidden="true"
          className="pointer-events-none! absolute top-0 left-0 border border-solid border-line2 bg-plate-solid px-(--space-3) py-(--space-2) text-assist leading-none whitespace-nowrap text-fg1 shadow-plate"
          style={{
            transform: `translate(${turnAt.x + (tipBefore ? -20 : 20)}px, ${turnAt.y}px) translate(${tipBefore ? '-100%' : '0'}, -50%)`,
          }}
        >
          {SUGGEST.turnTip}
        </span>
      )}
      <MapHandle
        kind="point"
        face={<CamMark />}
        aria-label={SUGGEST.pin}
        aria-describedby={hint}
        {...move(pin)}
      />
    </div>
  );
}
