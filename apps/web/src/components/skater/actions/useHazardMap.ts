import type { HazardDraft as HazardShapeDraft, HazardType, LatLng } from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import { useEffect, useMemo } from 'react';

import { hazardDraftToFeatureCollection } from '@/lib/hazardMap';
import { useCoarsePointer } from '@/lib/useCoarsePointer';
import type { HazardDraft } from '@/stores/hazardDraftStore';

import {
  bodyFit,
  defineMapSpec,
  type MapMode,
  type MapOverlay,
  type MapSpec,
} from '../map/mapSpec';
import { useLatest, useMapSpec } from '../map/useMapSpec';
import type { DrawingEdits } from './DrawingEditor';
import { drawnPoints, isClosedArea, mapModeFor, shapeOnLake } from './hazardFlowModel';

/**
 * Where the hazard flow draws (boards 3.2–3.6, and the stacked 5.10.1).
 *
 * The flow states what it wants of a map — the mode bar, the draft overlay, whether a click is its
 * own — as one {@link HazardFlowMapState}. On Explore that state becomes a **`flow`-slot spec** over
 * the lake's view (`useMapSpec`), and the lake's spec comes back the moment the flow ends. Stacked
 * inside the report sheet, the host (agent K) owns the instrument map and receives the same state
 * through `instrument.onMapState`, rendering it its own way.
 *
 * All four ways to draw take their taps from the map and their changes from the handles over it
 * (`DrawingEditor`, which the host draws from {@link HazardFlowMapState.drawing}), so a spot, a line, an
 * area and a stretch of shore are placed, changed and undone the same way.
 */

export interface HazardFlowMapState {
  /** The mode bar while the map is the input; `null` when it isn't listening. */
  mode: MapMode | null;
  /** The draft hazard (`hazardDraftToFeatureCollection`'s shape), keyed for a cheap diff. */
  draft: MapOverlay | null;
  /** What's drawn and the ways to change it, for the handles over the map; `null` with no type picked. */
  drawing: HazardDrawing | null;
  /** What's drawn is enough to post, by *Post*'s own rule (`shapeOnLake`): a line's first point isn't. */
  postable: boolean;
  /** True while a left-click belongs to the flow: a spot, a point, a corner, the shore's two ends. */
  capturing: boolean;
  /** A left-click while `capturing`, and how far on the ground a press there may be off, meters. */
  onCapture: (coord: LatLng, reachMeters?: number) => void;
  /** The mode bar's exit (its Esc cap): puts the drawing down, and keeps it. */
  onExitMode: () => void;
  /** The host's own Close: the flow's way out, whatever the map is doing. */
  onLeave: () => void;
}

/** The drawing as its handles stand (one of them perhaps still held), and what they do. */
export interface HazardDrawing {
  draft: HazardDraft;
  edits: DrawingEdits;
}

/** What a host that owns its own map hands a stacked flow (board 5.10.1). */
export interface HazardInstrument {
  /** Called whenever the flow's map state changes, and with `null` when the flow ends. */
  onMapState: (state: HazardFlowMapState | null) => void;
}

/** The draft as a keyed overlay; `null` when nothing is drawn. */
export function draftOverlay(
  shape: HazardShapeDraft | null,
  type: HazardType | null,
  outline: Polygon | MultiPolygon | null = null,
): MapOverlay | null {
  if (shape === null) return null;
  const data = hazardDraftToFeatureCollection(shape, type, outline);
  if (data.features.length === 0) return null;
  // Keyed by what's drawn, so an outline that arrives, or changes, draws it again.
  return { key: JSON.stringify(data), data };
}

/** Is a map click the flow's right now? An area that has closed has no corner left to put down. */
export function capturesClicks(draft: HazardDraft): boolean {
  return draft.placing && draft.hazardType !== null && !isClosedArea(draft);
}

/**
 * The flow's spec over a lake: the lake's own layers and framing, the draft drawn, and the click
 * the flow's while it's placing — never a navigation, so a click on another hazard or lake can't
 * yank the skater out of a half-drawn report.
 */
export function hazardFlowSpec(
  bodyId: string,
  subAreaId: string | undefined,
  state: Pick<HazardFlowMapState, 'mode' | 'draft' | 'capturing'>,
): MapSpec {
  return defineMapSpec({
    id: 'hazard-flow',
    focus: subAreaId === undefined ? { bodyId } : { bodyId, subAreaId },
    layers: { depth: true, places: true, putIns: true, labels: true, favorites: true },
    interactions: {
      select: false,
      requestLake: false,
      click: state.capturing ? 'capture' : 'none',
    },
    fit: bodyFit(bodyId, subAreaId),
    overlays: { draft: state.draft },
    mode: state.mode,
    dock: { zoom: true, layers: true, legend: true },
  });
}

export function useHazardMap({
  bodyId,
  subAreaId,
  draft,
  outline = null,
  instrument,
  edits,
  onCapture,
  onExit,
  onLeave,
}: {
  bodyId: string;
  subAreaId?: string;
  draft: HazardDraft | null;
  /** The lake's, once it's here: what's drawn is shown trimmed at the shore, as it will be filed. */
  outline?: Polygon | MultiPolygon | null;
  instrument?: HazardInstrument;
  /** What the handles over the map do. The same object for as long as the flow is open. */
  edits: DrawingEdits;
  onCapture: (coord: LatLng, reachMeters?: number) => void;
  /** Out of the drawing. */
  onExit: () => void;
  /** Out of the flow. */
  onLeave: () => void;
}): {
  spec: MapSpec;
  handlers: { onCapture: (coord: LatLng) => void; onExitMode: () => void };
} {
  const press = useCoarsePointer() ? 'tap' : 'click';
  // The host keeps this state, and redraws the flow with it: a mode made afresh each render would
  // go round for as long as the map waits.
  const mode = useMemo(() => (draft ? mapModeFor(draft, press) : null), [draft, press]);
  const overlay = useMemo(
    // What another way of drawing left behind is no part of this one, so it isn't drawn as if it were.
    () =>
      draft && (draft.drawKind === 'shore' || drawnPoints(draft).length > 0)
        ? draftOverlay(draft.shape, draft.hazardType, outline)
        : null,
    [draft, outline],
  );
  const drawing = useMemo(
    () => (draft && draft.hazardType !== null ? { draft, edits } : null),
    [draft, edits],
  );
  const capturing = draft ? capturesClicks(draft) : false;
  const postable = useMemo(
    () => draft !== null && shapeOnLake(draft, outline) !== null,
    [draft, outline],
  );
  const latest = useLatest({ onCapture, onExit, onLeave });

  // Explore: the flow slot over the lake's view. Stacked with an instrument: the host's map, so the
  // region map behind the report's scrim is left exactly as its view declared it.
  const spec = useMemo(
    () => hazardFlowSpec(bodyId, subAreaId, { mode, draft: overlay, capturing }),
    [bodyId, subAreaId, mode, overlay, capturing],
  );
  const handlers = useMemo(
    () => ({
      onCapture: (coord: LatLng, reachMeters?: number) =>
        latest.current.onCapture(coord, reachMeters),
      onExitMode: () => latest.current.onExit(),
    }),
    [latest],
  );

  const onMapState = instrument?.onMapState;
  useEffect(() => {
    if (!onMapState) return;
    onMapState({
      mode,
      draft: overlay,
      drawing,
      postable,
      capturing,
      ...handlers,
      onLeave: () => latest.current.onLeave(),
    });
  }, [onMapState, mode, overlay, drawing, postable, capturing, handlers, latest]);
  useEffect(() => (onMapState ? () => onMapState(null) : undefined), [onMapState]);

  return { spec, handlers };
}

/**
 * The flow slot on the region map. A component, not a branch in the hook: `useMapSpec` declares for
 * as long as it's mounted, and a stacked flow must leave the region map exactly as its view said.
 */
export function RegionFlowSpec({
  spec,
  handlers,
}: {
  spec: MapSpec;
  handlers: { onCapture: (coord: LatLng) => void; onExitMode: () => void };
}): null {
  useMapSpec(spec, { slot: 'flow', ...handlers });
  return null;
}
