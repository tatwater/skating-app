/**
 * The polygon draw control — terra-draw, **lazy-loaded**.
 *
 * MapLibre ships no draw control. terra-draw (MIT, 1.32) is the plan of record over
 * `@mapbox/mapbox-gl-draw`, which needs a compat shim and drags Mapbox styling assumptions with it;
 * its MapLibre adapter peers on `maplibre-gl >= 4` and we're on 5.24.
 *
 * **Two callers, deliberately one module** (A05b Decision 2). A02 built this for the admin sub-area
 * editor and its doc comment said "admin-only", which stopped being true when A05b gave skaters
 * freeform hazard polygons — the primitive D51 always described as the opt-in/advanced one. A second
 * wrapper around the same engine would be two places for a draw bug to live; sharing it also means
 * Vite emits **one** ~218 kB chunk for both routes rather than one each, since both dynamic imports
 * name the same specifier.
 *
 * **Still loaded on demand, and never in the main bundle.** A skater who never draws a polygon never
 * fetches it. That was the founder call at kickoff: the chunk is a real cost on a phone on lake ice,
 * and it is paid only by the person who asked for the tool. It is web-only regardless of who asks —
 * terra-draw's adapters all target `maplibre-gl`, the DOM library, and mobile's map is a native
 * module, so there is no version of this that ships to a phone at all.
 *
 * The paste-GeoJSON escape hatch stays **admin-only** and is not a nicety: it's the break-glass path
 * if this import ever fails, and the way an operator loads a shape traced somewhere else.
 */

import type * as maplibregl from 'maplibre-gl';
import type { TerraDraw, TerraDrawExtend, TerraDrawMouseEvent } from 'terra-draw';
import type { TerraDrawMapLibreGLAdapter } from 'terra-draw-maplibre-gl-adapter';

/** The subset of terra-draw this app touches, so the dynamic import needs no `any` at call sites. */
export interface PolygonDrawControl {
  /**
   * Arm polygon drawing. Each finished ring is handed to `onFinish`. `from` is the corners of a ring
   * left open, to carry on after the last of them.
   */
  startDrawing: (from?: readonly GeoJSON.Position[]) => void;
  /**
   * Take back the last corner of a ring still open, and say so to `onCorners`. Nothing to take back,
   * nothing happens.
   */
  undoCorner: () => void;
  /**
   * Switch to selection with the drawn ring already selected, so its vertices can be dragged, inserted
   * at midpoints and deleted straight away. This is what D51 meant when it called freeform polygons the expensive primitive, and
   * the reason this engine is worth its chunk to the skater who armed it.
   */
  startEditing: () => void;
  /** Disarm, leaving anything already drawn on screen. */
  stopDrawing: () => void;
  /**
   * Replace the tracked ring with this one. What makes a snapped shore band editable: A05b Decision 3
   * says a band is an ordinary polygon draft the moment it's derived, and that is only true if the
   * vertex editor can be handed one it didn't draw.
   */
  setPolygon: (polygon: GeoJSON.Polygon | null) => void;
  /** Drop every drawn shape. */
  clear: () => void;
  /** Tear down and detach from the map. */
  destroy: () => void;
}

export interface PolygonDrawOptions {
  /** A ring was completed. Fires once per finished shape, not on every drag. */
  onFinish?: (polygon: GeoJSON.Polygon) => void;
  /**
   * The tracked ring changed — a finish, or a vertex dragged in edit mode. `null` when the last
   * shape was removed. Callers holding live draft state (the hazard form) read this; the sub-area
   * editor, which saves an explicit snapshot, uses `onFinish` alone.
   */
  onChange?: (polygon: GeoJSON.Polygon | null) => void;
  /**
   * The corners put down so far, each time one lands, while the ring is still open. A caller that
   * takes these isn't told of an open ring by `onChange`, whose polygon then carries the pointer
   * along as if it were a corner.
   */
  onCorners?: (corners: GeoJSON.Position[]) => void;
  /**
   * Disarm after the first finished ring (the default). A stray click must not start a second shape
   * the author hasn't noticed and would then save by accident.
   */
  singleShape?: boolean;
}

/**
 * The engine holds nine places, and quietly takes no shape with more: a map click has fifteen, so a line
 * traced by clicks and then adjusted as an area came up with no corners to drag.
 */
const engineSized = (at: GeoJSON.Position): GeoJSON.Position => at.map((n) => Number(n.toFixed(9)));

/** A click this near a ring's first corner, or its last again, closes it: the engine's own default. */
const CLOSES_WITHIN_PX = 40;

/**
 * **The map goes when it likes.** A page that closes takes its map down before or after the tool that
 * was drawing on it, whichever React gets to first, and a removed map has none of the engine's sources
 * left: the engine wiping them threw, and took the whole app with it. So the engine stops as the map
 * does, without touching what is gone; whatever is asked of the control after that does nothing.
 *
 * Returns the control's `destroy`, which can come before the map goes, after it, or twice.
 */
function endWithMap(
  map: maplibregl.Map,
  draw: TerraDraw,
  adapter: TerraDrawMapLibreGLAdapter<maplibregl.Map>,
  Base: typeof TerraDrawExtend.TerraDrawBaseAdapter,
): () => void {
  const unregister = adapter.unregister.bind(adapter);
  adapter.unregister = () => {
    // `remove` takes the map's style, and every source and layer on it.
    if (map.style) {
      unregister();
      return;
    }
    adapter.clear = () => {};
    // The listeners are still the engine's to take off, and what it had left to draw to drop.
    Base.prototype.unregister.call(adapter);
  };
  const stop = () => {
    map.off('remove', stop);
    draw.stop();
  };
  map.on('remove', stop);
  return stop;
}

/**
 * A control whose every call does nothing once the engine has stopped, which refuses them all by
 * throwing: the map can go while a caller still holds this.
 */
// biome-ignore lint/suspicious/noExplicitAny: any arguments at all, handed on as they came
function whileEnabled<Control extends Record<keyof Control, (...args: any[]) => void>>(
  draw: TerraDraw,
  control: Control,
): Control {
  const safe = {} as Control;
  for (const name of Object.keys(control) as (keyof Control)[]) {
    safe[name] = ((...args: unknown[]) => {
      if (draw.enabled) control[name](...args);
    }) as Control[typeof name];
  }
  return safe;
}

/**
 * **A pinch is for the map.** The engine follows the first finger only, so zooming in on a corner
 * dragged the corner along under it, and lifting off put one down. A second finger calls off what the
 * first was doing (`callOff`, given the way to end the engine's drag), and nothing more is heard from
 * the first until it has been lifted and put down again.
 */
function leavePinchesToMap(
  map: maplibregl.Map,
  adapter: TerraDrawMapLibreGLAdapter<maplibregl.Map>,
  { onDragStart, callOff }: { onDragStart: () => void; callOff: (endDrag: () => void) => void },
): void {
  let pinching = false;
  /** Ends the engine's drag where the finger last was; `null` while there isn't one. */
  let endDrag: (() => void) | null = null;
  const onPointerDown = (event: PointerEvent) => {
    pinching = !event.isPrimary;
    if (!pinching || endDrag === null) return;
    const end = endDrag;
    endDrag = null;
    callOff(end);
  };
  const register = adapter.register.bind(adapter);
  adapter.register = (callbacks) => {
    register({
      ...callbacks,
      onClick: (event) => {
        if (!pinching) callbacks.onClick(event);
      },
      onDragStart: (event, setMapDraggability) => {
        if (pinching) return;
        onDragStart();
        endDrag = () => callbacks.onDragEnd(event, setMapDraggability);
        callbacks.onDragStart(event, setMapDraggability);
      },
      onDrag: (event, setMapDraggability) => {
        if (!pinching) callbacks.onDrag(event, setMapDraggability);
      },
      onDragEnd: (event, setMapDraggability) => {
        endDrag = null;
        if (!pinching) callbacks.onDragEnd(event, setMapDraggability);
      },
    });
    // Ahead of the engine's own, so it's known to be a pinch by the time the engine is told anything.
    map.getCanvas().addEventListener('pointerdown', onPointerDown, true);
  };
  const unregister = adapter.unregister.bind(adapter);
  adapter.unregister = () => {
    map.getCanvas().removeEventListener('pointerdown', onPointerDown, true);
    unregister();
  };
}

/**
 * Attach a polygon draw control to a map.
 *
 * The polygon mode carries terra-draw's own `ValidateNotSelfIntersecting`, so a crossing ring can't
 * be *finished* on this path at all. That is a courtesy, not the guarantee: `isValidHazardShape`
 * refuses one on the server too, where a client's manners are not evidence.
 *
 * This control never writes anything. The hazard form previews what it emits and the skater decides
 * whether to post; the sub-area editor previews it as its yellow draft layer, and the server clips
 * whatever gets saved to the parent regardless (A02 Decision 10).
 */
export async function createPolygonDraw(
  map: maplibregl.Map,
  options: PolygonDrawOptions,
): Promise<PolygonDrawControl> {
  const [
    {
      TerraDraw,
      TerraDrawExtend,
      TerraDrawPolygonMode,
      TerraDrawSelectMode,
      ValidateNotSelfIntersecting,
    },
    { TerraDrawMapLibreGLAdapter },
  ] = await Promise.all([import('terra-draw'), import('terra-draw-maplibre-gl-adapter')]);

  const adapter = new TerraDrawMapLibreGLAdapter({ map });
  // Picking the ring, or putting it back as it was, is a change to the engine, and none to the ring.
  let quiet = false;
  let beforeDrag: GeoJSON.Polygon | null = null;
  leavePinchesToMap(map, adapter, {
    onDragStart: () => {
      // Nothing is dragged while a ring is drawn: what's open then is the pointer's as much as ours.
      beforeDrag = draw.getMode() === 'select' ? currentPolygon() : null;
    },
    callOff: (endDrag) => {
      const ring = beforeDrag;
      quiet = true;
      endDrag();
      if (ring !== null) {
        setPolygon(ring);
        startEditing();
      }
      quiet = false;
      if (ring !== null) options.onChange?.(ring);
    },
  });
  // Every click passes through here on its way to the engine: that's when a corner lands, and how an
  // open ring is put down again, the way it was drawn.
  let press: ((event: TerraDrawMouseEvent) => void) | null = null;
  const register = adapter.register.bind(adapter);
  adapter.register = (callbacks) => {
    press = callbacks.onClick;
    register({
      ...callbacks,
      onClick: (event) => {
        if (!options.onCorners || event.button !== 'left' || event.isContextMenu) {
          callbacks.onClick(event);
          return;
        }
        // The engine puts the corner where the pointer last was, not where the click is, and holds the
        // pointer back from anywhere the sides would cross. So the pointer goes to the click first,
        // and a click it couldn't follow puts nothing down.
        callbacks.onMouseMove(event);
        if (!pointerFollowed(event)) return;
        callbacks.onClick(event);
        const corners = openCorners();
        if (corners !== null) options.onCorners(corners);
      },
    });
  };

  const draw = new TerraDraw({
    adapter,
    modes: [
      new TerraDrawPolygonMode({
        validation: ValidateNotSelfIntersecting,
        pointerDistance: CLOSES_WITHIN_PX,
      }),
      new TerraDrawSelectMode({
        // There is one ring to edit, so a press beside it doesn't let go of it: the corners the caller
        // says can be dragged would be gone, and the drag would move the map.
        allowManualDeselection: false,
        flags: {
          polygon: {
            feature: {
              // The shape does not move as a unit. Dragging a whole footprint off the spot it was
              // drawn on is the one edit that turns a hazard into a claim about somewhere nobody
              // stood — so vertices move and the polygon doesn't.
              draggable: false,
              selfIntersectable: false,
              coordinates: { draggable: true, midpoints: true, deletable: true },
            },
          },
        },
      }),
    ],
  });
  const destroy = endWithMap(map, draw, adapter, TerraDrawExtend.TerraDrawBaseAdapter);
  draw.start();

  /** The one ring this control tracks — everything here is single-shape by construction. */
  const currentPolygon = (): GeoJSON.Polygon | null => {
    for (const feature of draw.getSnapshot()) {
      if (feature.geometry?.type === 'Polygon') return feature.geometry as GeoJSON.Polygon;
    }
    return null;
  };

  const openFeature = () =>
    draw
      .getSnapshot()
      .find((f) => f.geometry.type === 'Polygon' && f.properties.currentlyDrawing === true);
  /** An open ring as the engine holds it: the corners, the pointer, the first corner again. */
  const openRing = (): GeoJSON.Position[] =>
    (openFeature()?.geometry as GeoJSON.Polygon | undefined)?.coordinates[0] ?? [];
  /**
   * The corners of the ring still being drawn; `null` when none is. Cut to the count the engine puts
   * on the ring for this (terra-draw 1.13's "current coordinate count"). No count, no corners: never
   * a guess at one.
   */
  const openCorners = (): GeoJSON.Position[] | null => {
    const open = openFeature();
    if (open === undefined) return null;
    const down = open.properties.committedCoordinateCount;
    return openRing().slice(0, typeof down === 'number' ? down : 0);
  };
  /** Is the ring's pointer where this click is, or will the click close the ring? */
  const pointerFollowed = ({ lng, lat, containerX, containerY }: TerraDrawMouseEvent): boolean => {
    const pointer = openRing().at(-2);
    if (!pointer) return true;
    // The engine rounds what it holds to nine places.
    if (Math.abs((pointer[0] ?? 0) - lng) < 1e-8 && Math.abs((pointer[1] ?? 0) - lat) < 1e-8) {
      return true;
    }
    const corners = openCorners() ?? [];
    return (
      corners.length >= 3 &&
      [corners[0], corners.at(-1)].some(([x = 0, y = 0] = []) => {
        const at = adapter.project(x, y);
        return Math.hypot(at.x - containerX, at.y - containerY) < CLOSES_WITHIN_PX;
      })
    );
  };

  draw.on('finish', (id) => {
    if (quiet) return;
    const feature = draw.getSnapshotFeature(id);
    if (feature?.geometry?.type !== 'Polygon') return;
    options.onFinish?.(feature.geometry as GeoJSON.Polygon);
    options.onChange?.(feature.geometry as GeoJSON.Polygon);
    if (options.singleShape !== false) draw.setMode('static');
  });

  // Dragging a vertex emits `change`, never `finish` — so a control listening only for finish would
  // render the drag and then store the shape as it was before it.
  draw.on('change', (_ids, type) => {
    if (options.onCorners && openFeature() !== undefined) return; // `onCorners` tells of this one
    if (type === 'create' || quiet) return; // covered by `finish`; a mid-draw ring isn't a draft yet
    options.onChange?.(currentPolygon());
  });

  const startDrawing = (from: readonly GeoJSON.Position[] = []) => {
    draw.setMode('polygon');
    for (const [lng = 0, lat = 0] of from) {
      press?.({
        lng,
        lat,
        // Nowhere near the ring's first corner on screen, so a small ring isn't closed on the way.
        containerX: Number.POSITIVE_INFINITY,
        containerY: Number.POSITIVE_INFINITY,
        button: 'left',
        heldKeys: [],
        isContextMenu: false,
      });
    }
  };
  const startEditing = () => {
    draw.setMode('select');
    const ring = draw.getSnapshot().find((f) => f.geometry.type === 'Polygon');
    if (ring?.id === undefined) return;
    const was = quiet;
    quiet = true;
    draw.selectFeature(ring.id);
    quiet = was;
  };
  const setPolygon = (polygon: GeoJSON.Polygon | null) => {
    draw.clear();
    if (!polygon) return;
    // `mode` is how terra-draw's store knows which mode owns a feature; without it the ring is
    // rendered but not selectable, which is the whole point of handing it over.
    draw.addFeatures([
      {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: polygon.coordinates.map((ring) => ring.map(engineSized)),
        },
        properties: { mode: 'polygon' },
      },
    ] as Parameters<typeof draw.addFeatures>[0]);
  };

  return whileEnabled(draw, {
    startDrawing,
    undoCorner: () => {
      const corners = openCorners();
      if (corners === null || corners.length === 0) return;
      const left = corners.slice(0, -1);
      startDrawing(left);
      options.onCorners?.(left);
    },
    startEditing,
    stopDrawing: () => draw.setMode('static'),
    setPolygon,
    clear: () => draw.clear(),
    destroy,
  });
}

/** The line's control (B01-6b): a known feature drawn as a line with a width. The ring's shape. */
export interface LineDrawControl {
  /** Arm line drawing: a click per vertex, the last one clicked again (or a double-click) to end. */
  startDrawing: () => void;
  /** Vertex editing on the tracked line: drag, insert at midpoints, delete. */
  startEditing: () => void;
  /** Replace the tracked line, ready to edit. */
  setLine: (line: GeoJSON.LineString | null) => void;
  clear: () => void;
  destroy: () => void;
}

export interface LineDrawOptions {
  /** A line was finished (its last vertex placed) — once per drawn line. */
  onFinish?: (line: GeoJSON.LineString) => void;
  /** The tracked line changed: a finish, or a vertex moved; `null` once removed. */
  onChange?: (line: GeoJSON.LineString | null) => void;
}

/**
 * Attach a line draw control: terra-draw's line mode and its vertex editor, from the same lazy chunk
 * as the polygon's (one dynamic import names both). Multi-shape on purpose, as the console's ring is:
 * select mode fires a `finish` on each vertex drag, and a single-shape control would go static there.
 */
export async function createLineDraw(
  map: maplibregl.Map,
  options: LineDrawOptions,
): Promise<LineDrawControl> {
  const [
    { TerraDraw, TerraDrawExtend, TerraDrawLineStringMode, TerraDrawSelectMode },
    { TerraDrawMapLibreGLAdapter },
  ] = await Promise.all([import('terra-draw'), import('terra-draw-maplibre-gl-adapter')]);

  const adapter = new TerraDrawMapLibreGLAdapter({ map });
  // As the ring's: picking it or putting it back is no change to the line.
  let quiet = false;
  let beforeDrag: GeoJSON.LineString | null = null;
  leavePinchesToMap(map, adapter, {
    onDragStart: () => {
      beforeDrag = draw.getMode() === 'select' ? currentLine() : null;
    },
    callOff: (endDrag) => {
      const line = beforeDrag;
      quiet = true;
      endDrag();
      if (line !== null) {
        setLine(line);
        startEditing();
      }
      quiet = false;
      if (line !== null) options.onChange?.(line);
    },
  });
  const draw = new TerraDraw({
    adapter,
    modes: [
      new TerraDrawLineStringMode(),
      new TerraDrawSelectMode({
        allowManualDeselection: false, // as the ring's: there is one line, and it stays picked
        flags: {
          linestring: {
            feature: {
              // As the ring's: vertices move, the line as a whole doesn't.
              draggable: false,
              coordinates: { draggable: true, midpoints: true, deletable: true },
            },
          },
        },
      }),
    ],
  });
  const destroy = endWithMap(map, draw, adapter, TerraDrawExtend.TerraDrawBaseAdapter);
  draw.start();

  const currentLine = (): GeoJSON.LineString | null => {
    for (const feature of draw.getSnapshot()) {
      if (feature.geometry?.type === 'LineString') return feature.geometry as GeoJSON.LineString;
    }
    return null;
  };

  draw.on('finish', (id) => {
    if (quiet) return;
    const feature = draw.getSnapshotFeature(id);
    if (feature?.geometry?.type !== 'LineString') return;
    options.onFinish?.(feature.geometry as GeoJSON.LineString);
    options.onChange?.(feature.geometry as GeoJSON.LineString);
  });
  draw.on('change', (_ids, type) => {
    if (type === 'create' || quiet) return; // a line still being drawn isn't a draft yet
    options.onChange?.(currentLine());
  });

  const startEditing = () => {
    draw.setMode('select');
    const line = draw.getSnapshot().find((f) => f.geometry.type === 'LineString');
    if (line?.id === undefined) return;
    const was = quiet;
    quiet = true;
    draw.selectFeature(line.id);
    quiet = was;
  };
  const setLine = (line: GeoJSON.LineString | null) => {
    draw.clear();
    if (!line) return;
    draw.addFeatures([
      {
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: line.coordinates.map(engineSized) },
        properties: { mode: 'linestring' },
      },
    ] as Parameters<typeof draw.addFeatures>[0]);
  };

  return whileEnabled(draw, {
    startDrawing: () => draw.setMode('linestring'),
    startEditing,
    setLine,
    clear: () => draw.clear(),
    destroy,
  });
}

/**
 * Parse a pasted GeoJSON string into a Polygon/MultiPolygon, or say why it isn't one.
 *
 * The **admin** break-glass path (and the way a shape traced in QGIS gets in) — a skater never sees
 * it. Accepts a bare geometry, a `Feature`, or a one-feature `FeatureCollection`, because all three
 * are things people actually paste — insisting on the exact right wrapper would be pedantry at the
 * moment someone is working around a broken draw control.
 */
export function parsePastedPolygon(
  text: string,
): { ok: true; polygon: GeoJSON.Polygon | GeoJSON.MultiPolygon } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "That isn't valid JSON." };
  }
  const geometry = unwrapGeometry(parsed);
  if (!geometry) return { ok: false, error: "Couldn't find a geometry in there." };
  if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') {
    return {
      ok: false,
      error: `A sub-area has to be a Polygon or MultiPolygon, not a ${geometry.type}.`,
    };
  }
  return { ok: true, polygon: geometry };
}

/**
 * The geometry in a pasted GeoJSON value: a bare geometry, a `Feature`'s, or a one-feature
 * `FeatureCollection`'s — `null` when there is none.
 */
export function unwrapGeometry(value: unknown): GeoJSON.Geometry | null {
  if (typeof value !== 'object' || value === null) return null;
  const node = value as { type?: string; geometry?: unknown; features?: unknown };
  if (node.type === 'FeatureCollection' && Array.isArray(node.features)) {
    return node.features.length === 1 ? unwrapGeometry(node.features[0]) : null;
  }
  if (node.type === 'Feature') return unwrapGeometry(node.geometry);
  return typeof node.type === 'string' ? (value as GeoJSON.Geometry) : null;
}
