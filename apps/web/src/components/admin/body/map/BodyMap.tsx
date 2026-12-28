import type { NaipCreditRange } from '@skating/core';
import { type ReactNode, useMemo, useState } from 'react';

import { type BBoxLike, fitCamera, stillSurface } from '@/lib/mapSurface';
import { landingOf } from '../frame/landing';
import { useMapJump, useMapToolClaim } from '../frame/mapTool';
import { useAerialSwitch } from './aerialSwitch';
import { BodyMapPane, type BodyMapPaneProps } from './BodyMapPane';
import { BodyMapStill, type StillContour } from './BodyMapStill';
import { type BodyMapMode, bodyMapPalette } from './bodyMapPalette';
import { drawScene, layerSwitches, rackRows } from './bodyScene';
import { type AerialLoad, useStillAerial } from './consoleAerial';
import type { BodyMapLayer, BodyMapScene } from './mapDescriptors';
import { FIT_PADDING, useBodyMapCanvas } from './useBodyMapCanvas';
import { useMapToolEngine } from './useMapToolEngine';
import { useStretch } from './useStretch';

/**
 * The console map, whole: a scene in, the map drawn. `BodyMap` is the app's (a live MapLibre
 * canvas); `BodyMapStillView` is a story's (the same chrome over an SVG still of the same scene,
 * at a fixed size). The rack's switches start from the open tab's layers and the operator's own
 * switches last until the tab or the body changes (`resetKey`) — all but the summer aerial's, the
 * rack's last row, which is the viewer's own and kept across tabs, bodies and visits
 * (`aerialSwitch`) — and is there only where the deployment has an archive (`summerAerialAvailable`):
 * without one there is no row and no layer, and the viewer's stored switch is left as it was.
 */

type Common = {
  /** The body's bounds: what the camera frames and may not wander far from. */
  bbox: BBoxLike;
  scene: BodyMapScene;
  /** A new key (the body and its open tab) puts the rack back to the scene's own layers. */
  resetKey: string;
  /** What the open tab mounts at the map's foot (its dock). */
  foot?: ReactNode;
  className?: string;
};

const NO_SWITCHES: Partial<Record<BodyMapLayer, boolean>> = {};

/**
 * The rack's switches. **A tab change restores that tab's defaults**: the operator's own switches
 * belong to the key they were made under, and are cleared — not parked — when the key changes, so
 * Bays turned off in Shape comes back on after a visit to Names. (The deliberate rememberings are
 * elsewhere and say so: the map's camera through a theme switch, the list's scroll per list.)
 */
function useRack(scene: BodyMapScene, resetKey: string) {
  const [operator, setOperator] = useState<{
    key: string;
    on: Partial<Record<BodyMapLayer, boolean>>;
  }>({ key: resetKey, on: {} });
  // A new key drops the switches made under the old one, during the render that sees it.
  if (operator.key !== resetKey) setOperator({ key: resetKey, on: {} });
  const own = operator.key === resetKey ? operator.on : NO_SWITCHES;
  const switches = useMemo(() => layerSwitches(scene.layers, own), [scene.layers, own]);
  const drawn = useMemo(() => drawScene(scene, switches), [scene, switches]);
  return {
    drawn,
    rack: rackRows(scene.items, switches, scene.notes),
    onLayerChange: (layer: BodyMapLayer, on: boolean) =>
      setOperator({ key: resetKey, on: { ...own, [layer]: on } }),
  };
}

export function BodyMap({
  bbox,
  scene,
  resetKey,
  mode,
  foot,
  aerialScale,
  picks,
  className,
}: Common & {
  mode: BodyMapMode;
  /** The marks that open something on a click (`BodyMapPane`'s). */
  picks?: BodyMapPaneProps['picks'];
  /** The scale's form over the photograph: `AERIAL_SCALE`'s, unless a story compares the other. */
  aerialScale?: BodyMapPaneProps['aerialScale'];
}) {
  const { drawn, rack, onLayerChange } = useRack(scene, resetKey);
  const [aerial, setAerial] = useAerialSwitch();
  // The tool a tab claimed (B01-6): its engine on this map, its mode bar over it.
  const tool = useMapToolClaim();
  const jump = useMapJump();
  const placed = tool?.engine.kind === 'point' ? tool.engine.point : null;
  const stretch = useStretch(bbox, [placed, jump?.point]);
  const canvas = useBodyMapCanvas({ bbox, mode, drawn, aerial, stretch });
  // A tool draws on the map, so it takes the map's inks (the dark map's over the summer aerial).
  const palette = useMemo(() => bodyMapPalette(canvas.inks), [canvas.inks]);
  useMapToolEngine(canvas.liveMap, tool, palette, jump);
  const engine = tool?.engine;
  const landsAt = useMemo(() => (engine === undefined ? null : landingOf(engine)), [engine]);
  return (
    <BodyMapPane
      tool={
        tool === null
          ? null
          : {
              mode: tool.mode,
              ...(tool.line !== undefined ? { line: tool.line } : {}),
              ...(tool.step !== undefined ? { step: tool.step } : {}),
              onExit: tool.onExit,
              takesPointer: tool.engine.kind !== 'none',
              ...(landsAt !== null ? { landsAt } : {}),
            }
      }
      coordinates
      className={className}
      surface={canvas.surface}
      ground={canvas.ground}
      drawn={drawn}
      rack={rack}
      onLayerChange={onLayerChange}
      {...(canvas.aerialAvailable && { aerial: { on: aerial, onChange: setAerial } })}
      overAerial={canvas.aerialOn}
      credit={canvas.aerialCredit}
      aerialLoad={canvas.aerialLoad}
      {...(aerialScale !== undefined && { aerialScale })}
      onZoomIn={canvas.zoomIn}
      onZoomOut={canvas.zoomOut}
      atMinZoom={canvas.atMinZoom}
      atMaxZoom={canvas.atMaxZoom}
      foot={foot}
      picks={picks}
    />
  );
}

/** The same map over a still, at a fixed size: what a story and a test render. */
export function BodyMapStillView({
  bbox,
  scene,
  contourLines,
  resetKey,
  width,
  height,
  hoverId,
  foot,
  aerial: aerialAtFirst = false,
  aerialAvailable = true,
  aerialRange = null,
  aerialLoad,
  aerialScale,
  tool = null,
  picks,
  className,
}: Common & {
  width: number;
  /** The contour lines a story stands in for the archive's tiles, drawn while Bathy is on. */
  contourLines?: readonly StillContour[];
  height: number;
  hoverId?: string | null;
  /** The summer aerial's switch as the story opens (a still keeps its own, never the viewer's). */
  aerial?: boolean;
  /** The deployment has an archive: the rack has its *Summer aerial* row (unless a story says not). */
  aerialAvailable?: boolean;
  /** The flights under the story's view, for its credit; `null` is *None in view*. */
  aerialRange?: NaipCreditRange | null;
  /** Where the story's photograph stands: in (or *None in view* with no range), unless said. */
  aerialLoad?: AerialLoad;
  /** The scale's form over the story's photograph (`AERIAL_SCALE`'s, unless it compares). */
  aerialScale?: BodyMapPaneProps['aerialScale'];
  /** A tool held on the still (the app's comes from the tab's claim): its mode bar over the map. */
  tool?: BodyMapPaneProps['tool'];
  /** The marks that open something on a click. */
  picks?: BodyMapPaneProps['picks'];
}) {
  const { drawn, rack, onLayerChange } = useRack(scene, resetKey);
  const [aerialSwitch, setAerial] = useState(aerialAtFirst);
  const aerial = aerialSwitch && aerialAvailable;
  const still = useStillAerial(aerialRange, aerialLoad);
  const [zoomStep, setZoomStep] = useState(0);
  const surface = useMemo(() => {
    const camera = fitCamera(bbox, width, height, FIT_PADDING);
    return stillSurface(width, height, { ...camera, zoom: camera.zoom + zoomStep });
  }, [bbox, width, height, zoomStep]);
  return (
    <BodyMapPane
      tool={tool}
      coordinates
      className={className}
      surface={surface}
      ground={
        <BodyMapStill
          surface={surface}
          drawn={drawn}
          aerial={aerial}
          {...(contourLines !== undefined && { contourLines })}
        />
      }
      drawn={drawn}
      rack={rack}
      onLayerChange={onLayerChange}
      {...(aerialAvailable && { aerial: { on: aerial, onChange: setAerial } })}
      overAerial={aerial}
      credit={still.credit}
      aerialLoad={aerial ? still.load : null}
      {...(aerialScale !== undefined && { aerialScale })}
      onZoomIn={() => setZoomStep((z) => z + 1)}
      onZoomOut={() => setZoomStep((z) => z - 1)}
      atMinZoom={zoomStep <= -1}
      hoverId={hoverId ?? null}
      foot={foot}
      picks={picks}
    />
  );
}
