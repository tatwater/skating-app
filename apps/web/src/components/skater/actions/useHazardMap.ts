import type { HazardDraft as HazardShapeDraft, HazardType, LatLng } from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import type * as maplibregl from 'maplibre-gl';
import { useEffect, useMemo, useRef } from 'react';

import { hazardDraftToFeatureCollection } from '@/lib/hazardMap';
import { createPolygonDraw, type PolygonDrawControl } from '@/lib/polygonDraw';
import { useCoarsePointer } from '@/lib/useCoarsePointer';
import type { HazardDraft } from '@/stores/hazardDraftStore';

import { defineMapSpec, type MapMode, type MapOverlay, type MapSpec } from '../map/mapSpec';
import { useLatest, useMapInstance, useMapSpec } from '../map/useMapSpec';
import { mapModeFor } from './hazardFlowModel';

/**
 * Where the hazard flow draws (boards 3.2–3.6, and the stacked 5.10.1).
 *
 * The flow states what it wants of a map — the mode bar, the draft overlay, whether a click is its
 * own — as one {@link HazardFlowMapState}. On Explore that state becomes a **`flow`-slot spec** over
 * the lake's view (`useMapSpec`), and the lake's spec comes back the moment the flow ends. Stacked
 * inside the report sheet, the host (agent K) owns the instrument map and receives the same state
 * through `instrument.onMapState`, rendering it its own way.
 *
 * The one imperative piece is the area tool: terra-draw has to own GL sources, so it attaches to
 * the live map (`useMapInstance()` on Explore, `instrument.map` stacked) — the exception the map
 * contract carves out for exactly this — and removes itself when the area is done.
 */

export interface HazardFlowMapState {
  /** The mode bar while the map is the input; `null` when it isn't listening. */
  mode: MapMode | null;
  /** The draft hazard (`hazardDraftToFeatureCollection`'s shape), keyed for a cheap diff. */
  draft: MapOverlay | null;
  /** True while a left-click belongs to the flow (a spot, a line, the shore's two ends). */
  capturing: boolean;
  /** A left-click while `capturing`. */
  onCapture: (coord: LatLng) => void;
  /** The mode bar's exit (its Esc cap): puts the drawing down, and keeps it. */
  onExitMode: () => void;
  /** The host's own Close: the flow's way out, whatever the map is doing. */
  onLeave: () => void;
}

/** What a host that owns its own map hands a stacked flow (board 5.10.1). */
export interface HazardInstrument {
  map: maplibregl.Map | null;
  loaded: boolean;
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

/** Is a map click the flow's right now? The area belongs to terra-draw, so it isn't. */
export function capturesClicks(draft: HazardDraft): boolean {
  return draft.placing && draft.hazardType !== null && draft.drawKind !== 'area';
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
    fit: { kind: 'body', bodyId },
    overlays: { draft: state.draft },
    mode: state.mode,
    dock: { zoom: true, layers: true, legend: true },
  });
}

/** Distinct corners from a closed GeoJSON ring (a draft holds them unclosed). */
export function ringCorners(polygon: GeoJSON.Polygon | null): LatLng[] | null {
  const ring = polygon?.coordinates[0];
  if (!ring || ring.length < 2) return null;
  const [first, last] = [ring[0], ring[ring.length - 1]];
  const closed = first?.[0] === last?.[0] && first?.[1] === last?.[1];
  return (closed ? ring.slice(0, -1) : ring).map(toLatLng);
}

function toLatLng([lng = 0, lat = 0]: GeoJSON.Position): LatLng {
  return { lat, lng };
}

export function useHazardMap({
  bodyId,
  subAreaId,
  draft,
  outline = null,
  instrument,
  onCapture,
  onAreaRing,
  onAreaCorners,
  onExit,
  onLeave,
}: {
  bodyId: string;
  subAreaId?: string;
  draft: HazardDraft | null;
  /** The lake's, once it's here: what's drawn is shown trimmed at the shore, as it will be filed. */
  outline?: Polygon | MultiPolygon | null;
  instrument?: HazardInstrument;
  onCapture: (coord: LatLng) => void;
  /** The ring closed, or a corner of it was dragged. */
  onAreaRing: (ring: LatLng[] | null) => void;
  /** A corner went down on a ring still open. */
  onAreaCorners: (corners: LatLng[]) => void;
  /** Out of the drawing. */
  onExit: () => void;
  /** Out of the flow. */
  onLeave: () => void;
}): {
  spec: MapSpec;
  handlers: { onCapture: (coord: LatLng) => void; onExitMode: () => void };
  /** Take back the last corner of an area still being drawn: the tool's own, so its to undo. */
  undoCorner: () => void;
} {
  const press = useCoarsePointer() ? 'tap' : 'click';
  // The host keeps this state, and redraws the flow with it: a mode made afresh each render would
  // go round for as long as the map waits.
  const mode = useMemo(() => (draft ? mapModeFor(draft, press) : null), [draft, press]);
  const overlay = useMemo(
    () => (draft ? draftOverlay(draft.shape, draft.hazardType, outline) : null),
    [draft, outline],
  );
  const capturing = draft ? capturesClicks(draft) : false;
  const latest = useLatest({ onCapture, onAreaRing, onAreaCorners, onExit, onLeave });

  // Explore: the flow slot over the lake's view. Stacked with an instrument: the host's map, so the
  // region map behind the report's scrim is left exactly as its view declared it.
  const spec = useMemo(
    () => hazardFlowSpec(bodyId, subAreaId, { mode, draft: overlay, capturing }),
    [bodyId, subAreaId, mode, overlay, capturing],
  );
  const handlers = useMemo(
    () => ({
      onCapture: (coord: LatLng) => latest.current.onCapture(coord),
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
      capturing,
      ...handlers,
      onLeave: () => latest.current.onLeave(),
    });
  }, [onMapState, mode, overlay, capturing, handlers, latest]);
  useEffect(() => (onMapState ? () => onMapState(null) : undefined), [onMapState]);

  // The area tool, on whichever map the flow draws on.
  const region = useMapInstance();
  const map = instrument ? instrument.map : region.map;
  const loaded = instrument ? instrument.loaded : region.loaded;
  const drawing = draft?.placing === true && draft.drawKind === 'area' && draft.hazardType !== null;
  const draftRef = useLatest(draft);
  const tool = useRef<PolygonDrawControl | null>(null);
  useEffect(() => {
    if (!drawing || !map || !loaded) return;
    let control: PolygonDrawControl | null = null;
    let canceled = false;
    // Only what the skater does to the ring is news: handing one back empties the tool first, and
    // taking the tool off empties it last.
    let listening = false;
    let tracing = true;
    void createPolygonDraw(map, {
      // The corners go live as the ring closes, and stay so after each drag.
      singleShape: false,
      onFinish: () => {
        if (!listening || !tracing) return;
        tracing = false;
        control?.startEditing();
      },
      onChange: (polygon) => {
        if (listening) latest.current.onAreaRing(ringCorners(polygon));
      },
      onCorners: (corners) => {
        if (listening) latest.current.onAreaCorners(corners.map(toLatLng));
      },
    })
      .then((made) => {
        if (canceled) {
          made.destroy();
          return;
        }
        control = made;
        tool.current = made;
        // An area already drawn is handed back for dragging; one left open carries on.
        const shape = draftRef.current?.shape;
        const ring =
          shape?.geometryKind === 'polygon' ? shape.vertices.map((v) => [v.lng, v.lat]) : [];
        if (ring.length >= 3) {
          tracing = false;
          made.setPolygon({ type: 'Polygon', coordinates: [[...ring, ring[0] as number[]]] });
          made.startEditing();
        } else {
          made.startDrawing(draftRef.current?.ringOpen ? ring : []);
        }
        listening = true;
      })
      .catch(() => {
        // The chunk failed to load: the other three ways to draw still work, and Done leaves.
      });
    return () => {
      canceled = true;
      listening = false;
      tool.current = null;
      control?.destroy();
    };
  }, [drawing, map, loaded, latest, draftRef]);

  return { spec, handlers, undoCorner: () => tool.current?.undoCorner() };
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
