/**
 * The map spec: what one view asks of the one persistent region map (B03 §1.8).
 *
 * `SkaterMap` is never unmounted across `/`, `/water/$id`, the panels and Latest's `?view=map`, so
 * nothing about a view may outlive it by accident. A view states the *whole* of what it wants — a
 * field it leaves out takes the default here, never the last view's value — and `SkaterMap` diffs
 * the old spec against the new one and applies only the difference. That is what "no view inherits
 * the last view's layers" means in code (a card still loading is the one exception, on purpose:
 * `panelLoadingSpec`), and `diffMapSpec` / `applyMapSpecOps` are pure so it can be
 * proven rather than hoped (`mapSpec.test.ts`).
 *
 * **Hazards are not a field.** A focused lake always draws its hazards (the layers menu shows the
 * row locked on, board 3.16): no spec and no toggle can hide one, so "the app quietly stopped drawing
 * the warning" isn't a state this type can express (D3).
 */

import { type BBox, bboxIntersects } from '@skating/core';

/** The layers a view can ask for. Hazards are deliberately absent: see the module note. */
export const SPEC_LAYERS = ['depth', 'places', 'putIns', 'tracks', 'labels', 'favorites'] as const;
export type SpecLayer = (typeof SPEC_LAYERS)[number];
export type SpecLayers = Readonly<Record<SpecLayer, boolean>>;

/**
 * What a left-click on the map does.
 * - `navigate`: a hazard opens `/hazard/$id`, a listed body `/water/$id` (`interactions.select`).
 * - `capture`: the coordinate goes to the declaring view's `onCapture`; nothing navigates.
 * - `none`: the map takes no click at all.
 */
export type MapClickMode = 'navigate' | 'capture' | 'none';

export interface MapInteractions {
  pan: boolean;
  zoom: boolean;
  /** A click on a listed body or hazard opens it. Only read when `click` is `navigate`. */
  select: boolean;
  /** A click on unlisted water sets the store's `pendingMapClick` (the request-a-lake flow). */
  requestLake: boolean;
  click: MapClickMode;
}

/** The dock's controls this view shows (boards 1.1, 1.2, 3.16). Return-to-region isn't one: it follows the camera. */
export const DOCK_CONTROLS = ['zoom', 'layers', 'locate', 'imagery', 'cams', 'legend'] as const;
export type DockControl = (typeof DOCK_CONTROLS)[number];
export type DockControls = Readonly<Record<DockControl, boolean>>;

/**
 * What to frame. `null` leaves the camera where the skater put it. **A fit runs once per `key`**: the
 * same fit in the next spec does nothing, so a re-render never undoes a pan; a new key frames again.
 */
export type MapFit =
  /** A body, resolved by `SkaterMap` from its own focus read (a deep link has no bbox to pass). */
  | {
      kind: 'body';
      bodyId: string;
      /** Frame this bay of it, once it's known to be one; the lake, if it turns out not to be. */
      subAreaId?: string;
      /**
       * Only if the map isn't on it already, and never again as a phone's sheet grows or goes: where
       * somebody has the lake is where it stays (its cameras).
       */
      keep?: true;
      /**
       * When somebody chose it by name, ms. It's framed again for that even if the map was sent there already:
       * they may have wandered off since, and they've asked for it. Once for each choice.
       */
      chosen?: number;
    }
  | { kind: 'bounds'; key: string; bounds: [[number, number], [number, number]] }
  | { kind: 'point'; key: string; lng: number; lat: number; zoom?: number }
  /** The five-state framing. */
  | { kind: 'region' };

/** The fit's identity: what `diffMapSpec` compares, so a fit runs once per key. */
export function fitKey(fit: MapFit | null): string | null {
  if (fit === null) return null;
  switch (fit.kind) {
    case 'body':
      return `body:${fit.bodyId}${fit.subAreaId === undefined ? '' : `:${fit.subAreaId}`}`;
    case 'region':
      return 'region';
    case 'bounds':
    case 'point':
      return `${fit.kind}:${fit.key}`;
  }
}

/** When the lake a fit is of was chosen by name; 0 where it wasn't. */
export function chosenAt(fit: MapFit | null): number {
  return fit?.kind === 'body' ? (fit.chosen ?? 0) : 0;
}

/** The lake a view is about: drives selection, its hazards, put-ins, places, depth and tracks. */
export interface MapFocus {
  bodyId: string;
  /** A bay framed inside the lake (`?sub=`, board 1.10). */
  subAreaId?: string;
  /** The hazard an inset card is open on: brackets on its mark, the others recede (board 2.1). */
  hazardId?: string;
  /** That hazard was opened from off the map (a report, the lake's list, a link): where its mark can't be seen, the map goes to it, once. */
  reveal?: true;
  /**
   * The camera that's open: brackets on its mark, and the way it looks drawn larger. The map slides just
   * far enough to show both, once, at the zoom it has (`camPan`).
   */
  camId?: string;
}

/** Geometry a view draws for itself. Compared by `key`, because comparing GeoJSON per render isn't free. */
export interface MapOverlay {
  key: string;
  data: GeoJSON.FeatureCollection;
}

/**
 * - `track`: one report's own path, over the lake's aggregate (a line).
 * - `photos`: a report's photo pins (points).
 * - `readings`: a report's thickness readings that have a spot (points).
 * - `draft`: the hazard being authored — `hazardDraftToFeatureCollection`'s shape.
 * - `samples`: the lake's weather sample points on its Weather tab (board 1.7) — points with a
 *   `name` and `lit` (the one being read).
 */
export const MAP_OVERLAYS = ['track', 'photos', 'readings', 'draft', 'samples'] as const;
export type MapOverlayName = (typeof MAP_OVERLAYS)[number];
export type MapOverlays = Readonly<Record<MapOverlayName, MapOverlay | null>>;

/** A transient mode's bar (the kit's `MapModeBar`). Its exit is the declaring view's `onExitMode`. */
export interface MapMode {
  mode: string;
  line?: string;
  step?: string;
  /** The exit's name, when the mode's exit does more than leave the mode ("Close" the flow). */
  exitLabel?: string;
}

/**
 * What the key says of the `track` overlay: whose line it is, and the device it was recorded on, as
 * the server credits it. Stated by the view, since the map draws the line without knowing either.
 */
export interface MapTrackKey {
  title: string;
  credit?: string;
}

export interface MapSpec {
  /** Names the declaring view — a debugging aid on the pane's `data-map-spec`, never logic. */
  id: string;
  /** False: the pane hides and every map read is skipped. A page that declares nothing gets this. */
  visible: boolean;
  focus: MapFocus | null;
  layers: SpecLayers;
  interactions: MapInteractions;
  fit: MapFit | null;
  overlays: MapOverlays;
  /** The key's words for the `track` overlay; `null` when it isn't keyed. */
  trackKey: MapTrackKey | null;
  /**
   * What the key says where the map has no hazard to show, so an empty one never looks like a clear lake (D3). A
   * phone's map has only that they're loading: the report's card says the rest.
   */
  hazardWords: string | null;
  /** Say how many of the lake's hazards there are while none of them is in view: the map went in to a part without. */
  countsHazards: boolean;
  mode: MapMode | null;
  dock: DockControls;
}

/** What a view passes: anything unstated takes the default below, never the previous view's value. */
export type MapSpecInput = Partial<
  Omit<MapSpec, 'layers' | 'interactions' | 'overlays' | 'dock'>
> & {
  id: string;
  layers?: Partial<SpecLayers>;
  interactions?: Partial<MapInteractions>;
  overlays?: Partial<MapOverlays>;
  dock?: Partial<DockControls>;
};

const NO_LAYERS: SpecLayers = {
  depth: false,
  places: false,
  putIns: false,
  tracks: false,
  labels: false,
  favorites: false,
};

const NO_OVERLAYS: MapOverlays = {
  track: null,
  photos: null,
  readings: null,
  draft: null,
  samples: null,
};

const DEFAULT_INTERACTIONS: MapInteractions = {
  pan: true,
  zoom: true,
  select: true,
  requestLake: false,
  click: 'navigate',
};

const NO_DOCK: DockControls = {
  zoom: false,
  layers: false,
  locate: false,
  imagery: false,
  cams: false,
  legend: false,
};

/** The spec with every default stated. */
export function defineMapSpec(input: MapSpecInput): MapSpec {
  return {
    id: input.id,
    visible: input.visible ?? true,
    focus: input.focus ?? null,
    layers: { ...NO_LAYERS, ...input.layers },
    interactions: { ...DEFAULT_INTERACTIONS, ...input.interactions },
    fit: input.fit ?? null,
    overlays: { ...NO_OVERLAYS, ...input.overlays },
    trackKey: input.trackKey ?? null,
    hazardWords: input.hazardWords ?? null,
    countsHazards: input.countsHazards ?? false,
    mode: input.mode ?? null,
    dock: { ...NO_DOCK, ...input.dock },
  };
}

/**
 * The spec in force when no view has declared one: no map at all. A page that knows nothing about
 * the map (Settings, a profile) gets a hidden pane and no reads, rather than the last view's map.
 */
export const HIDDEN_MAP_SPEC: MapSpec = defineMapSpec({
  id: 'hidden',
  visible: false,
  interactions: { pan: false, zoom: false, select: false, click: 'none' },
});

// ── The views' specs ──────────────────────────────────────────────────────────────────────────

const ALL_LAYERS: SpecLayers = {
  depth: true,
  places: true,
  putIns: true,
  tracks: true,
  labels: true,
  favorites: true,
};

/** `/`: nothing chosen — the lakes in view, labeled (board 1.1). */
export function exploreMapSpec(): MapSpec {
  return defineMapSpec({
    id: 'explore',
    layers: { labels: true, favorites: true },
    interactions: { requestLake: true },
    dock: { zoom: true, layers: true, locate: true },
  });
}

/** The bay a view is about, whether or not it's known yet to be one of its lake's. */
export function askedBay({ focus, fit }: MapSpec): string | null {
  return focus?.subAreaId ?? (fit?.kind === 'body' ? fit.subAreaId : undefined) ?? null;
}

/** A lake's frame, or one of its bays'. */
export function bodyFit(bodyId: string, subAreaId?: string): MapFit & { kind: 'body' } {
  return { kind: 'body', bodyId, ...(subAreaId !== undefined ? { subAreaId } : {}) };
}

/**
 * `/water/$id`: one lake, framed — depth, hazards, put-ins, places (board 1.2). The Weather tab adds
 * its sample points (`samples`, board 1.7).
 *
 * On a bay's page the bay is what's framed. `asked` is the bay the link names, stated before the bays
 * are read: the camera waits for it rather than flying to the lake and then to the bay. `chosen` is when
 * it was picked in search ({@link MapFit}).
 */
export function lakeMapSpec(
  bodyId: string,
  subAreaId?: string,
  samples: MapOverlay | null = null,
  asked: string | undefined = subAreaId,
  chosen?: number,
): MapSpec {
  return defineMapSpec({
    id: 'lake',
    focus: subAreaId === undefined ? { bodyId } : { bodyId, subAreaId },
    layers: ALL_LAYERS,
    overlays: { samples },
    interactions: { requestLake: true },
    fit: { ...bodyFit(bodyId, asked), ...(chosen !== undefined ? { chosen } : {}) },
    dock: { zoom: true, layers: true, imagery: true, cams: true, legend: true },
  });
}

/**
 * While a lake's cameras are open: the lake as it was, in the lake's own frame, so neither opening them,
 * going from one to the next nor closing them moves the zoom. `camId` is the one that's open, and `asked`
 * the bay the link names, as `lakeMapSpec` takes it.
 */
export function camsMapSpec(
  bodyId: string,
  subAreaId?: string,
  camId?: string,
  asked: string | undefined = subAreaId,
): MapSpec {
  return defineMapSpec({
    id: 'cams',
    focus: {
      bodyId,
      ...(subAreaId !== undefined ? { subAreaId } : {}),
      ...(camId !== undefined ? { camId } : {}),
    },
    layers: ALL_LAYERS,
    fit: { ...bodyFit(bodyId, asked), keep: true },
    dock: { zoom: true, layers: true },
  });
}

/**
 * A card with no lake to show: opened over no map (a link, a page without one) and not resolved yet,
 * or resolved to nothing. The lake it opened over isn't its own, so nothing is chosen.
 */
export const PANEL_LOADING_SPEC = defineMapSpec({
  id: 'panel-loading',
  dock: { zoom: true, layers: true },
});

/**
 * While a card resolves, the map stays as the view it opened over left it (`held`): same lake, same
 * layers, same dock. Letting go of the lake for that round trip would clear its depth, marks and
 * names, and draw them all again when the card names the same lake.
 *
 * The fit is held too, so the camera isn't framed again once the card asks for the lake's own fit —
 * except on a phone (`holdFit` false), where the card frames for its sheet and a held lake fit would
 * answer the sheet's rise first. What belonged to the last view alone goes with it: its overlays,
 * its mode, and the hazard its card was open on.
 */
export function panelLoadingSpec(held: MapSpec | null, holdFit: boolean): MapSpec {
  if (!held?.visible) return PANEL_LOADING_SPEC;
  const { focus } = held;
  return defineMapSpec({
    id: PANEL_LOADING_SPEC.id,
    focus: focus && {
      bodyId: focus.bodyId,
      ...(focus.subAreaId !== undefined ? { subAreaId: focus.subAreaId } : {}),
    },
    layers: held.layers,
    fit: holdFit ? held.fit : null,
    dock: held.dock,
  });
}

/**
 * `/report|hazard|bounty/$id`: an inset card over its lake's sidebar (rows 2). Same map as the lake,
 * and the fit has the lake's own key, so opening a card from the lake doesn't move the camera. A
 * hazard's does where its mark can't be seen, and only as far as that takes (`reveal`), and a report's goes to
 * what it drew where that's a small part of its lake (D690). A card about a bay, or opened from one, passes `subAreaId`, which selects the bay, frames it and
 * scrims the rest of the lake exactly as the lake's `?sub=` does, under the same key.
 */
export function panelMapSpec(
  bodyId: string,
  options: {
    subAreaId?: string;
    hazardId?: string;
    /** See {@link MapFocus.reveal}. */
    reveal?: boolean;
    track?: MapOverlay | null;
    /** The track's words in the key, once the view knows whose it is. */
    trackKey?: MapTrackKey | null;
    /** See {@link MapSpec.hazardWords}. */
    hazardWords?: string | null;
    /** See {@link MapSpec.countsHazards}. */
    countsHazards?: boolean;
    photos?: MapOverlay | null;
    readings?: MapOverlay | null;
    /**
     * Frame something other than the lake, or **`null` to frame nothing yet**.
     *
     * The hazard card passes a `MapFit` when the pin it is about does not sit on the lake it is
     * filed under (`strayHazardFit`), and the fit it opened over (`panelLoadingSpec`; `null` when
     * there was none) while it still has only half the answer — the hazard's box back and the
     * lake's not. Either holds the camera where the skater left it rather than flying it to a lake
     * that may turn out to be the wrong one, **without** giving up the lake's focus and layers, so
     * the pin they clicked stays drawn. A report passes the part of a big lake it's about, and a phone's
     * cards their own (`panelPhoneFit`).
     */
    fit?: MapFit | null;
  } = {},
): MapSpec {
  const {
    subAreaId,
    hazardId,
    reveal,
    track = null,
    trackKey = null,
    hazardWords = null,
    countsHazards = false,
    photos = null,
    readings = null,
    fit,
  } = options;
  return defineMapSpec({
    id: 'panel',
    focus: {
      bodyId,
      ...(subAreaId !== undefined ? { subAreaId } : {}),
      ...(hazardId !== undefined ? { hazardId } : {}),
      ...(reveal ? { reveal } : {}),
    },
    layers: ALL_LAYERS,
    fit: fit === undefined ? bodyFit(bodyId, subAreaId) : fit,
    overlays: { track, photos, readings },
    // Nothing to key without a line.
    trackKey: track === null ? null : trackKey,
    hazardWords,
    countsHazards,
    dock: { zoom: true, layers: true, imagery: true, cams: true, legend: true },
  });
}

/**
 * The frame for a hazard whose footprint is **not on the lake it is filed under**.
 *
 * Normally a hazard card keeps the lake's own fit key, so opening a pin from the lake you are
 * already looking at does not move the camera at all (board 2.1). That rule quietly assumes the pin
 * and the lake are in the same place. When they are not — a row whose `waterBodyId` points
 * somewhere else — the lake fit flies the map across the state to a body the skater never clicked,
 * and the pin they *did* click is left behind. Dev has exactly such a row: a pin drawn on Mascoma
 * filed under an unnamed body near Albany.
 *
 * So: when the hazard's box and the lake's box do not even touch, frame the hazard instead. Keyed
 * on the hazard, so it runs once; a point hazard's box is a few hundred meters across, so this
 * centers on it at a readable zoom rather than fitting a box that would push past max zoom.
 *
 * It is a guard, not a feature — for every hazard whose data agrees with itself this never fires,
 * and board 2.1's still camera is untouched.
 */
export function strayHazardFit(
  hazardId: string,
  hazard: BBox | null | undefined,
  body: BBox | null | undefined,
): MapFit | undefined {
  if (!hazard || !body) return undefined;
  if (bboxIntersects(hazard, body)) return undefined;
  return {
    kind: 'point',
    key: `hazard:${hazardId}`,
    lng: (hazard.minLng + hazard.maxLng) / 2,
    lat: (hazard.minLat + hazard.maxLat) / 2,
    zoom: STRAY_HAZARD_ZOOM,
  };
}

/** Close enough to read a few hundred meters of shoreline around the pin. */
export const STRAY_HAZARD_ZOOM = 14;

/** Latest's `?view=map` (board 4.4): the lakes in view, labeled; a click opens the lake. */
export function latestMapSpec(): MapSpec {
  return defineMapSpec({
    id: 'latest',
    layers: { labels: true, favorites: true },
    dock: { zoom: true, layers: true, locate: true },
  });
}

// ── What the viewer's own switches change ─────────────────────────────────────────────────────

/** The layers menu's switches: a view says what it can draw, the viewer can turn that down. */
export type LayerToggles = Readonly<Record<SpecLayer | 'imagery', boolean>>;

/**
 * A spec with the viewer's switches applied: a layer draws only if the view asks for it *and* the
 * viewer hasn't turned it off. A switch can't conjure a layer the view left out, and contours stand
 * down while imagery is on (D81).
 */
export function resolveMapSpec(spec: MapSpec, toggles: LayerToggles): MapSpec {
  const layers = Object.fromEntries(
    SPEC_LAYERS.map((layer) => [layer, spec.layers[layer] && toggles[layer]]),
  ) as Record<SpecLayer, boolean>;
  if (toggles.imagery) layers.depth = false;
  return { ...spec, layers };
}

// ── The differ ────────────────────────────────────────────────────────────────────────────────

export type MapSpecOp =
  | { kind: 'id'; id: string }
  | { kind: 'visible'; visible: boolean }
  | { kind: 'focus'; focus: MapFocus | null }
  | { kind: 'layer'; layer: SpecLayer; on: boolean }
  | { kind: 'interaction'; interactions: MapInteractions }
  | { kind: 'fit'; fit: MapFit | null }
  | { kind: 'overlay'; name: MapOverlayName; overlay: MapOverlay | null }
  | { kind: 'trackKey'; trackKey: MapTrackKey | null }
  | { kind: 'hazardWords'; hazardWords: string | null }
  | { kind: 'countsHazards'; countsHazards: boolean }
  | { kind: 'mode'; mode: MapMode | null }
  | { kind: 'dock'; control: DockControl; on: boolean };

function sameFocus(a: MapFocus | null, b: MapFocus | null): boolean {
  return (
    a?.bodyId === b?.bodyId &&
    a?.subAreaId === b?.subAreaId &&
    a?.hazardId === b?.hazardId &&
    a?.reveal === b?.reveal &&
    a?.camId === b?.camId
  );
}

function sameInteractions(a: MapInteractions, b: MapInteractions): boolean {
  return (
    a.pan === b.pan &&
    a.zoom === b.zoom &&
    a.select === b.select &&
    a.requestLake === b.requestLake &&
    a.click === b.click
  );
}

function sameTrackKey(a: MapTrackKey | null, b: MapTrackKey | null): boolean {
  return a?.title === b?.title && a?.credit === b?.credit;
}

function sameMode(a: MapMode | null, b: MapMode | null): boolean {
  return a?.mode === b?.mode && a?.line === b?.line && a?.step === b?.step;
}

/**
 * The operations that take the map from `prev` to `next`, or from nothing when `prev` is `null` — a
 * new instance (first load, or the theme's re-create) has none of the spec applied, so everything
 * comes through. Equal specs yield no operations at all, which is what makes applying on every
 * render free.
 */
export function diffMapSpec(prev: MapSpec | null, next: MapSpec): MapSpecOp[] {
  const ops: MapSpecOp[] = [];
  if (prev?.id !== next.id) ops.push({ kind: 'id', id: next.id });
  if (prev?.visible !== next.visible) ops.push({ kind: 'visible', visible: next.visible });
  if (!prev || !sameFocus(prev.focus, next.focus)) ops.push({ kind: 'focus', focus: next.focus });
  for (const layer of SPEC_LAYERS) {
    if (prev?.layers[layer] !== next.layers[layer]) {
      ops.push({ kind: 'layer', layer, on: next.layers[layer] });
    }
  }
  if (!prev || !sameInteractions(prev.interactions, next.interactions)) {
    ops.push({ kind: 'interaction', interactions: next.interactions });
  }
  if (!prev || fitKey(prev.fit) !== fitKey(next.fit) || chosenAt(prev.fit) !== chosenAt(next.fit))
    ops.push({ kind: 'fit', fit: next.fit });
  for (const name of MAP_OVERLAYS) {
    const overlay = next.overlays[name];
    if (!prev || prev.overlays[name]?.key !== overlay?.key) {
      ops.push({ kind: 'overlay', name, overlay });
    }
  }
  if (!prev || !sameTrackKey(prev.trackKey, next.trackKey)) {
    ops.push({ kind: 'trackKey', trackKey: next.trackKey });
  }
  if (prev?.hazardWords !== next.hazardWords) {
    ops.push({ kind: 'hazardWords', hazardWords: next.hazardWords });
  }
  if (prev?.countsHazards !== next.countsHazards) {
    ops.push({ kind: 'countsHazards', countsHazards: next.countsHazards });
  }
  if (!prev || !sameMode(prev.mode, next.mode)) ops.push({ kind: 'mode', mode: next.mode });
  for (const control of DOCK_CONTROLS) {
    if (prev?.dock[control] !== next.dock[control]) {
      ops.push({ kind: 'dock', control, on: next.dock[control] });
    }
  }
  return ops;
}

/** Applies operations to a spec. The differ's other half: `apply(prev, diff(prev, next))` is `next`. */
export function applyMapSpecOps(base: MapSpec, ops: readonly MapSpecOp[]): MapSpec {
  let spec = base;
  for (const op of ops) {
    switch (op.kind) {
      case 'id':
        spec = { ...spec, id: op.id };
        break;
      case 'visible':
        spec = { ...spec, visible: op.visible };
        break;
      case 'focus':
        spec = { ...spec, focus: op.focus };
        break;
      case 'layer':
        spec = { ...spec, layers: { ...spec.layers, [op.layer]: op.on } };
        break;
      case 'interaction':
        spec = { ...spec, interactions: op.interactions };
        break;
      case 'fit':
        spec = { ...spec, fit: op.fit };
        break;
      case 'overlay':
        spec = { ...spec, overlays: { ...spec.overlays, [op.name]: op.overlay } };
        break;
      case 'trackKey':
        spec = { ...spec, trackKey: op.trackKey };
        break;
      case 'hazardWords':
        spec = { ...spec, hazardWords: op.hazardWords };
        break;
      case 'countsHazards':
        spec = { ...spec, countsHazards: op.countsHazards };
        break;
      case 'mode':
        spec = { ...spec, mode: op.mode };
        break;
      case 'dock':
        spec = { ...spec, dock: { ...spec.dock, [op.control]: op.on } };
        break;
    }
  }
  return spec;
}

/** Whether two specs would draw the same map: the store keeps the old object when they would. */
export function sameMapSpec(a: MapSpec, b: MapSpec): boolean {
  return diffMapSpec(a, b).length === 0;
}

// ── What a click means ────────────────────────────────────────────────────────────────────────

/** What the click hit. `onUnlistedWater` is the basemap's water with no listed body over it. */
export interface MapClickHit {
  hazardId?: string;
  bodyId?: string;
  onUnlistedWater: boolean;
}

export type MapClickAction =
  | { kind: 'none' }
  | { kind: 'capture' }
  | { kind: 'hazard'; hazardId: string }
  | { kind: 'body'; bodyId: string }
  | { kind: 'request' };

/**
 * A left-click's meaning under a spec, in the order the map has always resolved it: a hazard lies
 * inside its lake, so the more specific and more safety-relevant target wins.
 */
export function mapClickAction(interactions: MapInteractions, hit: MapClickHit): MapClickAction {
  if (interactions.click === 'none') return { kind: 'none' };
  if (interactions.click === 'capture') return { kind: 'capture' };
  if (interactions.select && hit.hazardId !== undefined) {
    return { kind: 'hazard', hazardId: hit.hazardId };
  }
  if (interactions.select && hit.bodyId !== undefined) {
    return { kind: 'body', bodyId: hit.bodyId };
  }
  if (interactions.requestLake && hit.bodyId === undefined && hit.onUnlistedWater) {
    return { kind: 'request' };
  }
  return { kind: 'none' };
}
