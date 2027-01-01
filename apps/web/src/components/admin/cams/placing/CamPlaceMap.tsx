import { type PointerEvent, type ReactNode, useMemo, useRef, useState } from 'react';

import { Plate } from '@/components/kit/plate';
import { fitCamera, type MapSurface, stillSurface } from '@/lib/mapSurface';
import { cn } from '@/lib/utils';
import { BodyMapPane, type BodyMapPaneProps } from '../../body/map/BodyMapPane';
import { BodyMapStill } from '../../body/map/BodyMapStill';
import type { BodyMapMode } from '../../body/map/bodyMapPalette';
import { type DrawnScene, drawScene, layerSwitches } from '../../body/map/bodyScene';
import { useStillAerial } from '../../body/map/consoleAerial';
import { useBodyMapCanvas } from '../../body/map/useBodyMapCanvas';
import { HEAD_MAP_MAX_ZOOM } from '../../corpus/map/CorpusHeadMap';
import { EMBED_PADDING } from '../../inbox/map/InboxMap';
import { PlaceOverlay } from './PlaceOverlay';
import type { LakeOutline, placeFrame } from './placeFrame';
import type { Placement } from './placing';

/**
 * The aerial map a camera is placed on. Its lake's shore, the camera and its wedge; with no pin yet, a
 * press puts one down. The view stays put while the camera moves, so nothing slides out from under a hand.
 */
export interface CamPlaceMapProps {
  frame: NonNullable<ReturnType<typeof placeFrame>>;
  lake: LakeOutline | null;
  shown: Placement;
  /** Absent: it's only looked at. */
  onChange?: ((next: Placement) => void) | undefined;
  /** The map's height, as a class. */
  className?: string;
}

/** A press that moved further than this was a pan. */
const PRESS_PX = 6;

function useShore(lake: LakeOutline | null): DrawnScene {
  return useMemo(() => {
    const items =
      lake === null
        ? []
        : [
            {
              kind: 'outline' as const,
              id: 'lake',
              layer: 'outline' as const,
              geometry: lake,
              style: 'body' as const,
            },
          ];
    return { ...drawScene({ items }, layerSwitches({ outline: true })), keyKinds: [] };
  }, [lake]);
}

function Frame({
  shown,
  onChange,
  className,
  surface,
  overAerial,
  children,
  ...pane
}: Omit<CamPlaceMapProps, 'frame' | 'lake'> &
  Omit<BodyMapPaneProps, 'rack' | 'className'> & { children?: ReactNode }) {
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const asks = shown.point === null && onChange !== undefined;
  const put = (e: PointerEvent<HTMLDivElement>) => {
    const from = pressed.current;
    pressed.current = null;
    if (!asks || from === null || surface === null || !e.isPrimary) return;
    if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > PRESS_PX) return;
    const box = e.currentTarget.getBoundingClientRect();
    onChange({
      ...shown,
      point: surface.unproject({ x: e.clientX - box.left, y: e.clientY - box.top }),
    });
  };
  return (
    <div
      data-slot="cam-place-map"
      className={cn('relative w-full min-w-0 overflow-hidden', className)}
      onPointerDown={(e) => {
        // The zoom pair and the credits are the map's own.
        const own = 'button, a, [data-map-ui], .maplibregl-ctrl';
        const onMap = !(e.target as Element).closest(own);
        pressed.current = onMap && e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
      }}
      onPointerUp={put}
    >
      <BodyMapPane
        {...pane}
        surface={surface}
        overAerial={overAerial ?? false}
        rack={false}
        className={cn(
          '[&_[data-slot=map-dock]]:bottom-(--space-2_5) [&_[data-slot=map-graticule-label]]:hidden',
          // The map's own credits, out from under the zoom pair.
          '[&_.maplibregl-ctrl-bottom-right]:right-auto! [&_.maplibregl-ctrl-bottom-right]:left-0!',
          asks && '[&_canvas]:cursor-crosshair!',
        )}
        plate={
          asks ? (
            <Plate variant="plate" className="px-(--space-2_5) py-(--space-2) text-assist text-fg1">
              Press the map if you know the spot
            </Plate>
          ) : null
        }
      />
      {surface !== null && (
        <PlaceOverlay
          surface={surface}
          shown={shown}
          onChange={onChange}
          overAerial={overAerial ?? false}
        />
      )}
    </div>
  );
}

export function CamPlaceMap({
  frame,
  lake,
  mode,
  ...props
}: CamPlaceMapProps & { mode: BodyMapMode }) {
  const drawn = useShore(lake);
  const { point } = props.shown;
  const canvas = useBodyMapCanvas({
    bbox: frame.frame,
    mode,
    drawn,
    padding: EMBED_PADDING,
    reach: frame.reach,
    aerial: true,
    maxZoom: HEAD_MAP_MAX_ZOOM,
    zoomAbout: point === null ? null : [point.lng, point.lat],
  });
  return (
    <Frame
      {...props}
      surface={canvas.surface}
      ground={canvas.ground}
      drawn={drawn}
      overAerial={canvas.aerialOn}
      credit={canvas.aerialCredit}
      aerialLoad={canvas.aerialLoad}
      onZoomIn={canvas.zoomIn}
      onZoomOut={canvas.zoomOut}
      atMinZoom={canvas.atMinZoom}
      atMaxZoom={canvas.atMaxZoom}
    />
  );
}

/** The same map over a still, at a set size: what a story and a test draw. */
export function CamPlaceMapStill({
  frame,
  lake,
  width,
  height,
  ...props
}: CamPlaceMapProps & { width: number; height: number }) {
  const drawn = useShore(lake);
  const still = useStillAerial(null);
  const [step, setStep] = useState(0);
  const surface: MapSurface = useMemo(() => {
    const { center, zoom } = fitCamera(frame.frame, width, height, EMBED_PADDING);
    return stillSurface(width, height, { center, zoom: Math.min(HEAD_MAP_MAX_ZOOM, zoom) + step });
  }, [frame, width, height, step]);
  return (
    <div style={{ height }}>
      <Frame
        {...props}
        className="h-full"
        surface={surface}
        ground={<BodyMapStill surface={surface} drawn={drawn} aerial />}
        drawn={drawn}
        overAerial
        credit={still.credit}
        aerialLoad={still.load}
        onZoomIn={() => setStep((s) => s + 1)}
        onZoomOut={() => setStep((s) => s - 1)}
      />
    </div>
  );
}
