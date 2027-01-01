/**
 * The shared MapLibre shell (A02, Decision 12) — everything two maps in this app have in common.
 *
 * `MapView` was a 745-line imperative component that owned both the *canvas* (protocol registration,
 * basemap style, theme flavor, bounds, controls, viewport reporting, teardown) and the *skater map*
 * (water layers, hazards, pins, tracks, drawer navigation). The lake editor needs the first half and
 * almost none of the second, so the founder's call was one shell rather than a second canvas: one
 * place for map bugs, one style pipeline, one set of teardown rules.
 *
 * The seam is deliberately low. This hook owns nothing above "there is a map, themed, bounded, and
 * telling you where it's looking" — the caller registers its own sources, layers and handlers in
 * `onLoad`. Drawing it higher would produce a shell with a dozen conditional props, which is two
 * components wearing one name (the risk `plans/phases/A02-body-editor-and-subareas.md` flags under
 * *To settle during the build*).
 *
 * **The skater path must come out behaviorally identical**, which is the price of Decision 12 and a
 * testing obligation rather than an aspiration: the existing map suite runs green unchanged.
 */

import * as Sentry from '@sentry/tanstackstart-react';
import type { BBox } from '@skating/core';
import * as maplibregl from 'maplibre-gl';
import mapWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { PMTiles, Protocol } from 'pmtiles';
import { useEffect, useMemo, useRef, useState } from 'react';
import { isConfigured } from './env';
import { FoldedAttributionControl } from './mapAttribution';
import { isNoGraphics, MapStopped } from './noGraphics';
import { boundsToViewport, buildMapStyle, type MapFlavor, zoomForViewport } from './waterMap';

// MapLibre v6 needs Vite to bundle and serve the worker separately from the map.
if (typeof window !== 'undefined') maplibregl.setWorkerUrl(mapWorkerUrl);

export interface MapCanvasOptions {
  pmtilesUrl: string;
  /**
   * The whole-planet z0–6 overview archive, which draws the ocean and the continents everywhere the
   * regional archive has nothing to say. Blank ⇒ single-source style, as before the two-archive
   * basemap: the map renders, but stops dead at the regional archive's edge.
   */
  worldPmtilesUrl?: string;
  /** Basemap theme (D6/D34). A change re-creates the map; the shell preserves pan/zoom across it. */
  flavor: MapFlavor;
  /**
   * Pan limit, or omitted for none. The lake editor pins it to one lake's bbox (Decision 5). The
   * skater map no longer sets it at all: with a world overview under the map there is a whole planet
   * to look at, and `ReturnToRegion` handles the getting-back rather than a fence handling the
   * getting-away.
   */
  maxBounds?: [[number, number], [number, number]];
  initialCenter: [number, number];
  initialZoom: number;
  /**
   * Floor on zoom-out. The editor sets it to the zoom that fits its lake, which — with `maxBounds`
   * — is what makes "which lake am I editing" unambiguous rather than merely likely.
   */
  minZoom?: number;
  /** Frame these bounds on first load instead of using `initialCenter`/`initialZoom`. */
  fitBounds?: [[number, number], [number, number]] | null;
  /**
   * Register sources, layers and event handlers. Called once per map instance, inside `load`.
   * Read through a ref, so it may close over fresh values without re-creating the map.
   */
  onLoad: (map: maplibregl.Map) => void;
  /** The viewport + D49 zoom bucket, on first load and after every `moveend`. */
  onViewport?: (view: { viewport: BBox; zoom: number }) => void;
  /** Extra MapLibre controls beyond attribution — the skater map wants navigation, the editor doesn't. */
  navigationControl?: boolean;
  /**
   * A credit for something drawn whose source can't declare one, shown in the map's own credits
   * beside the sources' — the skater map's contour credit, which depends on whose lines are in
   * view, and the Tracks layer's makers. `null`/omitted shows none; a list shows each on its own
   * line. Changing it updates the credits in place, never the map.
   */
  extraAttribution?: string | readonly string[] | null;
}

/**
 * How many live maps are using the `pmtiles://` protocol handler.
 *
 * `addProtocol`/`removeProtocol` are **global** to maplibre-gl, not per-map, so an unmount that
 * unregisters unconditionally breaks any map still on screen — and the two surfaces that use this
 * shell (the skater map, kept mounted across the `_map` tree, and the lake editor) will overlap the
 * moment anything embeds one in the other. Refcounting costs two lines and removes the ordering
 * hazard entirely.
 */
let pmtilesUsers = 0;

/**
 * **The one `pmtiles://` protocol every map on the page reads through** — created when the first map
 * registers the scheme, dropped when the last one unregisters.
 *
 * Each map once built its own `Protocol` and only the first was ever registered, so no code could
 * reach the instance MapLibre was actually asking. That never mattered for the basemap and the
 * bathymetry archive, which nothing needs to touch once they load. It matters for the console's
 * summer aerial (B05-2), for a reason in `pmtiles` itself: a `Protocol` resolves each archive URL to
 * one `PMTiles` for its whole life, and that instance's header cache **keeps a rejected read** — a
 * header that failed once (a dropped connection, a blocked request) fails forever after, without
 * another request. And MapLibre never retries an errored tile: it counts it as loaded. So *Try
 * again* has to replace that one archive's instance on the registered protocol and re-add its source,
 * which needs the registered protocol in hand (`pmtilesProtocol`, `replacePmtilesArchive`).
 *
 * Every archive keeps its own `PMTiles` and its own cache (the library gives each instance one), so
 * replacing one archive's instance leaves the others' cached headers and directories alone. For the
 * basemap and the bathymetry archive nothing changes: they resolve through the registered protocol
 * exactly as before, and a theme switch that re-creates the only map on the page drops and rebuilds
 * the protocol exactly as it always did.
 */
let sharedProtocol: Protocol | null = null;

/** The registered `pmtiles://` protocol while any map is up, else `null`. */
export function pmtilesProtocol(): Protocol | null {
  return sharedProtocol;
}

/**
 * The `PMTiles` the registered protocol resolves `pmtiles://<url>` through, created and added if the
 * protocol has none yet — so a caller reading the archive's header (`getHeader()`) warms the very
 * cache MapLibre's requests will read, rather than a second copy. `null` while no map is up (no
 * protocol to add it to): a caller holding a live map always has one.
 *
 * `url` is the archive's URL as written after `pmtiles://` in the source — the protocol's key.
 */
export function pmtilesArchive(url: string): PMTiles | null {
  if (sharedProtocol === null) return null;
  const existing = sharedProtocol.get(url);
  if (existing !== undefined) return existing;
  const archive = new PMTiles(url);
  sharedProtocol.add(archive);
  return archive;
}

/**
 * A fresh `PMTiles` for `url` on the registered protocol, replacing the one it had and so the cached
 * header, directories and any rejection they held — *Try again*'s half of a retry (the caller then
 * removes and re-adds the map source, since MapLibre won't ask for an errored tile again). Every
 * other archive's instance and cache is untouched. `null` while no map is up.
 */
export function replacePmtilesArchive(url: string): PMTiles | null {
  if (sharedProtocol === null) return null;
  const archive = new PMTiles(url);
  sharedProtocol.add(archive);
  return archive;
}

// ── A map that never goes live ────────────────────────────────────────────────────────────────

/**
 * How long a map may go without `load`, while its page is visible, before the shell says so —
 * counted from the last time the page was shown, since a hidden page draws no frames to fire `load`
 * from. A cold first view takes about a second (B05-2's numbers); thirty is far past any network we
 * draw on, so a report means the map is stuck, not slow.
 */
export const LOAD_STALL_MS = 30_000;

/**
 * What a map's error says, on one line. **The words are pulled out because the console can hide them:**
 * MapLibre carries an error out of its worker as an object made to look like an `Error`, and a browser
 * writes such an object as the bare word "Error", with no message and no trace. A map that opened with one
 * of those said nothing about what had gone wrong.
 */
export function mapErrorLine(event: { error?: unknown; sourceId?: string }): string {
  const { name, message } = (event.error ?? {}) as { name?: string; message?: string };
  const what = message || name || 'no reason given';
  return event.sourceId ? `Map error (${event.sourceId}): ${what}` : `Map error: ${what}`;
}

/** Whether a stuck map went to Sentry this page — once a page, whichever map. */
let stallReported = false;
/** Maps this page has built, so a report says how far into the page's maps it came. */
let mapsBuilt = 0;

/** What has been said to Sentry about lost graphics this page: each way it can end, once. */
const lossesReported = new Set<LostGraphics['outcome']>();

/** Test support: report the next stuck or stopped map again, and count maps from zero. */
export function forgetMapReports(): void {
  stallReported = false;
  mapsBuilt = 0;
  lossesReported.clear();
}

/** What a stuck map says about itself: MapLibre's own public answers, nothing about the viewer. */
export interface LoadStall {
  /**
   * Each source in the style the shell built: `loaded`, `loading`, or `absent`. A source that failed
   * reads `loaded` (MapLibre counts it in) — `errorsBeforeLoad` is what says one did.
   */
  sources: Record<string, 'loaded' | 'loading' | 'absent'>;
  /** The style and its images (the sprite) in — `false` with every source loaded is the sprite. */
  styleLoaded: boolean;
  /**
   * Every tile in view in (or failed). `false` while no source is on the map: MapLibre's own answer
   * is a vacuous `true` there, since it has no tiles to wait on yet.
   */
  tilesLoaded: boolean;
  /** MapLibre would call itself loaded — then only a frame was missing (#187's shape). */
  mapLoaded: boolean;
  /**
   * This hook's map was re-created (a theme switch, new bounds), not its first. In development
   * React's StrictMode builds a first map twice, so there the first one counts as re-created too.
   */
  recreated: boolean;
  /**
   * This map's place among the maps the page has built (1 = the first). StrictMode's double build in
   * development counts too, so there the first map is 2.
   */
  mapOnPage: number;
  /** MapLibre `error` events before `load` — a failed source or sprite, logged at the time. */
  errorsBeforeLoad: number;
  /** Seconds since the page started — how early in the session it stuck. */
  pageAgeS: number;
  online: boolean;
}

/** The map's own account of why it hasn't fired `load`. Never throws: it is a report. */
export function loadStallOf(
  map: maplibregl.Map,
  sourceIds: readonly string[],
  at: Pick<LoadStall, 'recreated' | 'mapOnPage' | 'errorsBeforeLoad'>,
): LoadStall {
  const ask = (q: () => boolean): boolean => {
    try {
      return Boolean(q());
    } catch {
      return false;
    }
  };
  const sources: LoadStall['sources'] = {};
  for (const id of sourceIds) {
    if (!ask(() => map.getSource(id) !== undefined)) sources[id] = 'absent';
    else sources[id] = ask(() => map.isSourceLoaded(id)) ? 'loaded' : 'loading';
  }
  const anySource = Object.values(sources).some((state) => state !== 'absent');
  return {
    sources,
    styleLoaded: ask(() => map.isStyleLoaded() === true),
    tilesLoaded: anySource && ask(() => map.areTilesLoaded()),
    mapLoaded: ask(() => map.loaded()),
    ...at,
    pageAgeS: Math.round(performance.now() / 1000),
    online: navigator.onLine,
  };
}

/**
 * A map with no `load` after {@link LOAD_STALL_MS} visible: logged every time, and sent to Sentry
 * once a page (B05-2's theme-switch hang, seen three times early in one session and never
 * reproduced — this is what names its cause next time).
 */
function reportLoadStall(stall: LoadStall): void {
  console.warn('A map never fired load', stall);
  if (stallReported || !isConfigured.sentry) return;
  stallReported = true;
  Sentry.captureException(new Error('A map never fired load'), {
    level: 'warning',
    tags: { map: 'load-stall' },
    extra: { ...stall },
  });
}

/**
 * A browser that gave MapLibre no graphics to draw with, sent with the browser's own reason: the error's
 * words are the same whatever the cause, and Sentry reads only those. Sent from here, where every map
 * is built. The boundary that catches it sends it too, and Sentry drops an error it has already had.
 */
function reportNoGraphics(error: unknown): void {
  if (!isConfigured.sentry || !isNoGraphics(error)) return;
  Sentry.captureException(error, {
    tags: { map: 'no-graphics' },
    extra: { statusMessage: error.statusMessage, mapsBuilt },
  });
}

// ── A map that loses its graphics ─────────────────────────────────────────────────────────────

/**
 * How long a map that lost its graphics waits for them, while its page is visible, before it counts as
 * stopped. Browsers that give them back do it in about a second.
 */
export const GRAPHICS_WAIT_MS = 3_000;

/**
 * Losing them again this soon after getting them back stops the map there and then. Chrome and Edge turn
 * graphics off for good after a few crashes, so a map that may be causing them doesn't keep trying. Only
 * while the page has stayed on screen: one that was put away in between lost them to that.
 */
export const GRAPHICS_AGAIN_MS = 60_000;

/** What Sentry is told about a map that lost its graphics. Nothing about the viewer. */
export interface LostGraphics {
  outcome: 'recovered' | 'stopped';
  /** Seconds between losing them and this. */
  afterS: number;
  /** Lost again within {@link GRAPHICS_AGAIN_MS} of a recovery. */
  again: boolean;
  /** The page was hidden when they went, which a phone does to save power. */
  hidden: boolean;
  /** The map had come up before it lost them. */
  wasLive: boolean;
  /** This map's place among the maps the page has built. */
  mapOnPage: number;
  /** Seconds since the page started. */
  pageAgeS: number;
}

/** How a loss ended: logged every time, and sent to Sentry once a page for each way it can end. */
function reportLostGraphics(error: Error, loss: LostGraphics): void {
  console.warn(error.message, loss);
  if (lossesReported.has(loss.outcome) || !isConfigured.sentry) return;
  lossesReported.add(loss.outcome);
  Sentry.captureException(error, {
    ...(loss.outcome === 'recovered' ? { level: 'warning' } : {}),
    tags: { map: 'graphics-lost', outcome: loss.outcome },
    extra: { ...loss },
  });
}

/**
 * The class every MapLibre container in this app wears — **a height and a width, never a position**.
 *
 * MapLibre's own stylesheet declares `.maplibregl-map { position: relative }`, and it is loaded
 * with the canvas chunk, so it lands *after* the app's sheet. Both selectors are one class, so the
 * later one wins: an `absolute inset-0` container is silently turned back into a static-flow box
 * with `inset` doing nothing, which leaves it `height: 0`. MapLibre then sizes its canvas from
 * `getBoundingClientRect().height || 300` and the map draws a 300 px strip, or nothing at all.
 * Nothing errors, so the only symptom is a blank map.
 *
 * `size-full` asks for the same box without touching `position`, so the rule has nothing to
 * override. The pane around it (`MapPane`, `relative isolate overflow-clip`) is what positions it.
 *
 * `!` on the clip, since MapLibre's sheet says `overflow: hidden`, which the browser can still scroll to bring a
 * mark's focus into view. The marks are in here, and would all move off their places for a frame.
 */
export const MAP_CONTAINER_CLASS = 'size-full overflow-clip!';

export interface MapCanvas {
  containerRef: React.RefObject<HTMLDivElement | null>;
  mapRef: React.RefObject<maplibregl.Map | null>;
  /** True once `load` has fired — what *renders* over the map waits on this. */
  loaded: boolean;
  /**
   * The live map if its style is ready to be written to, else `null`.
   *
   * **Every effect that touches the map imperatively must gate on this, never on `mapRef.current`
   * plus `loaded`** (B03 §8.5). `loaded` is React state, so an effect body reads the value from the
   * render that scheduled it — while `mapRef` is mutated during the commit. A theme switch changes
   * `flavor` *and* the caller's palette in one render, so the cleanup that removes the old map and
   * the body that builds the new one both run in a commit where `loaded` still says `true`: a style
   * write in that window lands on a map whose style has not loaded and MapLibre throws
   * `Style is not done loading.`, which the error boundary turns into the crash screen. Reading
   * readiness from a ref the same commit updates keeps the two in step.
   *
   * This is a caller's whole dependency: it takes a new identity whenever readiness changes, which
   * is what re-runs their effect — and so re-applies everything — once the new map is ready. Listing
   * `loaded` beside it is redundant.
   */
  liveMap: () => maplibregl.Map | null;
  /**
   * The map lost its graphics and hasn't got them back. A skater's map throws it, and the note in its
   * place offers another try (`MapBoundary`). A map that doesn't stays blank, and is built again if they
   * ever return.
   */
  stopped: MapStopped | null;
}

/**
 * Create and own one MapLibre map.
 *
 * The re-create-on-theme-change behavior is inherited from `MapView` rather than reconsidered: the
 * basemap style is built per flavor, and rebuilding it in place would mean re-adding every caller's
 * layers anyway. `lastViewRef` carries pan/zoom across, so the user doesn't notice.
 */
export function useMapCanvas(options: MapCanvasOptions): MapCanvas {
  const {
    pmtilesUrl,
    worldPmtilesUrl,
    flavor,
    maxBounds,
    initialCenter,
    initialZoom,
    minZoom,
    fitBounds,
    navigationControl = true,
    extraAttribution = null,
  } = options;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  /**
   * The map that has fired `load`, **as state** rather than a boolean, so `liveMap` can key on it.
   *
   * A boolean would collapse: a `load` landing in the same React batch as the cleanup's reset — a
   * synchronous style, or a caller firing it inside the effect — would settle back on `true`, the
   * memo below would keep its identity and no caller effect would re-run, leaving the new instance
   * with no spec, no filters and no sources and no error anywhere. Two instances are never the same
   * object, so keying on the map itself cannot collapse that way.
   */
  const [loadedMap, setLoadedMap] = useState<maplibregl.Map | null>(null);
  const loaded = loadedMap !== null;
  // The same fact again, in a ref so it is true of `mapRef.current` *now* and not of whichever map
  // was live when the current render was scheduled — it is what closes the window between a `load`
  // and the re-render it schedules. See `MapCanvas.liveMap`.
  const styleLoadedRef = useRef(false);
  // A fresh identity per readiness change, so `liveMap` is a caller's whole dependency: it both reads
  // the map and re-runs their effect once a new one can take a write.
  const liveMap = useMemo(
    () => () => (loadedMap !== null && styleLoadedRef.current ? mapRef.current : null),
    [loadedMap],
  );
  const lastViewRef = useRef<{ center: [number, number]; zoom: number } | null>(null);
  const [stopped, setStopped] = useState<MapStopped | null>(null);
  /** Counts the times a map got its graphics back, each of which builds it again. */
  const [recoveries, setRecoveries] = useState(0);
  /** When this hook last got back graphics it lost in plain sight, `performance.now()`. */
  const recoveredAtRef = useRef(Number.NEGATIVE_INFINITY);
  // A phone that takes a hidden page's graphics may only say so once the page is shown again, so the loss
  // reads as one in plain sight. Going back and forth between two apps would then stop the map.
  useEffect(() => {
    const forgetRecovery = () => {
      if (document.visibilityState !== 'visible') recoveredAtRef.current = Number.NEGATIVE_INFINITY;
    };
    document.addEventListener('visibilitychange', forgetRecovery);
    return () => document.removeEventListener('visibilitychange', forgetRecovery);
  }, []);
  /** Maps this hook has built — past one, the live one is a re-create (a stuck map's report says). */
  const builtRef = useRef(0);

  // Both callbacks are read through refs so a caller can close over current state without the map
  // being torn down and rebuilt underneath it on every render.
  const onLoadRef = useRef(options.onLoad);
  onLoadRef.current = options.onLoad;
  const onViewportRef = useRef(options.onViewport);
  onViewportRef.current = options.onViewport;
  // The credits control of the live map, and the extra credit a re-created map starts from.
  const attributionRef = useRef<FoldedAttributionControl | null>(null);
  const extraAttributionRef = useRef(extraAttribution);
  extraAttributionRef.current = extraAttribution;

  // `maxBounds` and `fitBounds` are array literals a caller usually rebuilds each render; compare by
  // value so the map isn't re-created on every parent render.
  const boundsKey = JSON.stringify(maxBounds);
  const fitKey = JSON.stringify(fitBounds ?? null);

  // **The initial camera is read through a ref and is NOT a dependency**, and that distinction is
  // load-bearing rather than tidy. These three only matter at construction — MapLibre has consumed
  // them before `load` fires — so re-creating the map when their *identity* changes buys nothing and
  // costs everything: `LakeEditorMap` derives `initialCenter` from its body's bbox as a fresh array
  // literal each render, so with them in the dep array every parent state change (a finished draw,
  // a saved banner, a Convex query resolving) tore the canvas down and rebuilt it. That is visible
  // as a flicker and fatal to anything holding the map — the lazily-created terra-draw control keeps
  // a reference to the instance it attached to, so the editor could draw exactly one shape per page
  // load and then silently accept clicks that went nowhere.
  const initialViewRef = useRef({ center: initialCenter, zoom: initialZoom, minZoom });
  initialViewRef.current = { center: initialCenter, zoom: initialZoom, minZoom };

  // biome-ignore lint/correctness/useExhaustiveDependencies: bounds are compared by their serialized key.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    if (pmtilesUsers === 0) {
      sharedProtocol = new Protocol();
      maplibregl.addProtocol('pmtiles', sharedProtocol.tile);
    }
    pmtilesUsers++;
    const letGoOfProtocol = () => {
      pmtilesUsers = Math.max(0, pmtilesUsers - 1);
      if (pmtilesUsers === 0) {
        maplibregl.removeProtocol('pmtiles');
        sharedProtocol = null;
      }
    };

    const initialView = initialViewRef.current;
    const style = buildMapStyle({ regionUrl: pmtilesUrl, worldUrl: worldPmtilesUrl, flavor });
    const mapOptions: maplibregl.MapOptions = {
      container,
      style,
      // Restore pan/zoom across a theme-driven re-create; else the caller's initial framing.
      center: lastViewRef.current?.center ?? initialView.center,
      zoom: lastViewRef.current?.zoom ?? initialView.zoom,
      ...(maxBounds ? { maxBounds } : {}),
      ...(initialView.minZoom !== undefined ? { minZoom: initialView.minZoom } : {}),
      attributionControl: false, // replaced below by the folded one — see `mapAttribution`
      // **North is up, always.** A rotated map is a trap here rather than a feature: the navigation
      // control is built with `showCompass: false`, so once a two-finger twist or a right-drag has
      // spun the view there is no affordance anywhere to put it back — and nobody rotates a map on
      // purpose, they do it by accident while pinching to zoom. It costs a skater their bearings on
      // the one surface where "which way is the far shore" is the question being asked.
      //
      // Pitch goes with it. It is the same accidental two-finger gesture, and a tilted lake reads as
      // a different shape than the one on the polygon it is drawn from.
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    };
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map(mapOptions);
    } catch (error) {
      // An effect that throws has no cleanup, so what it took is given back here.
      letGoOfProtocol();
      reportNoGraphics(error);
      throw error;
    }
    mapRef.current = map;
    // The other two rotation paths, which are handler methods rather than constructor options: the
    // two-finger twist (the accidental one) and shift+arrows on the keyboard. `touchZoomRotate` stays
    // enabled — pinch-to-zoom is essential — with only its rotation half switched off.
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    // The credits, compact and folded behind an ⓘ that stays on the map — see `mapAttribution`
    // for why MapLibre's own `compact: true` is not enough on its own.
    const attribution = new FoldedAttributionControl();
    attribution.setExtraAttribution(extraAttributionRef.current);
    map.addControl(attribution);
    attributionRef.current = attribution;
    if (navigationControl) {
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    }

    const syncViewport = () => {
      const c = map.getCenter();
      lastViewRef.current = { center: [c.lng, c.lat], zoom: map.getZoom() };
      onViewportRef.current?.({
        viewport: boundsToViewport(map.getBounds()),
        zoom: zoomForViewport(map.getZoom()),
      });
    };

    // ⚠ **A source that fails before `load` must ask for a frame.** MapLibre fires `load` from a
    // rendered frame once the style and every source are in, and a source whose metadata fails (an
    // archive the browser refuses) is marked loaded with an `error` and no data event — so nothing
    // asks for another frame. When that failure is the last thing the style waits on and lands
    // after the last frame, `load` never fires: the map is drawn but never live, and a caller's
    // layers never arrive. It showed after a theme switch (the re-created map's archive fetch
    // racing its first frames): a headless browser hung on every flip of a looped probe, and the
    // founder saw it in a real one. A listener takes MapLibre's own logging of the error away, so
    // it logs it itself, in words (`mapErrorLine`).
    let live = false;
    let errorsBeforeLoad = 0;
    map.on('error', (event) => {
      console.error(mapErrorLine(event), event.error);
      if (!live) {
        errorsBeforeLoad++;
        map.triggerRepaint();
      }
    });

    // A map still not live after `LOAD_STALL_MS` of the page being visible says what it waits on
    // (`reportLoadStall`). Hidden, MapLibre draws no frames and so fires no `load`: the clock stops,
    // and starts over when the page is shown — else a map shown a moment before the clock ran out
    // would be reported mid-way through its first visible frames, looking stuck on a request.
    builtRef.current++;
    mapsBuilt++;
    const at = { recreated: builtRef.current > 1, mapOnPage: mapsBuilt };
    const sourceIds = Object.keys(style.sources);
    let stallTimer: ReturnType<typeof setTimeout> | undefined;
    const watchLoad = () => {
      clearTimeout(stallTimer);
      stallTimer = undefined;
      if (document.visibilityState !== 'visible') return;
      stallTimer = setTimeout(
        () => reportLoadStall(loadStallOf(map, sourceIds, { ...at, errorsBeforeLoad })),
        LOAD_STALL_MS,
      );
    };
    const stopWatchingLoad = () => {
      clearTimeout(stallTimer);
      document.removeEventListener('visibilitychange', watchLoad);
    };
    watchLoad();
    document.addEventListener('visibilitychange', watchLoad);

    map.on('load', () => {
      live = true;
      stopWatchingLoad();
      // Re-measure the container. A cheap guard, not a fix for an observed bug.
      //
      // MapLibre sizes its canvas **once, synchronously, in the constructor**, falling back to
      // 400×300 if the container measures zero, and its `ResizeObserver` only fires on subsequent
      // *changes* — so a container that is briefly zero at construction and correct forever after
      // produces a 300px map inside a full-height box, with the viewport query framed on bounds
      // nobody is looking at. That was never possible while the map was a fixed `75vh` block; now
      // that its height comes from the flex layout, it is one unsettled frame away.
      map.resize();
      styleLoadedRef.current = true;
      // Frame the caller's bounds before anything reads the viewport, so the first query is scoped to
      // what the user will actually be looking at rather than to the pre-fit view.
      if (fitBounds && !lastViewRef.current)
        map.fitBounds(fitBounds, { padding: 24, animate: false });
      onLoadRef.current(map);
      setLoadedMap(map);
      syncViewport(); // first query, framed on the initial view
    });
    map.on('moveend', syncViewport);

    // ⚠ **A map that loses its graphics is let go of at once, and built again when they return.**
    // MapLibre takes the style off the map as they go, so `setData` and `setFeatureState` throw. It keeps a
    // copy to put back, but an `addSource` in between leaves that copy with nothing on it: the map comes
    // back empty, with no error. So nothing is written to it from here (`liveMap` is `null`), and what
    // comes back is a new map with the caller's own layers, as after a theme switch.
    // MapLibre sends the same pair of events when it restarts its workers, which no graphics were lost
    // for: the map is built again, and nothing is reported.
    let loss: { since: number; hidden: boolean; again: boolean; real: boolean } | null = null;
    let waitTimer: ReturnType<typeof setTimeout> | undefined;
    const reportLoss = (error: Error, outcome: LostGraphics['outcome']) => {
      if (loss === null) return;
      const { since, hidden, again } = loss;
      reportLostGraphics(error, {
        outcome,
        afterS: Math.round((performance.now() - since) / 100) / 10,
        again,
        hidden,
        wasLive: live,
        mapOnPage: at.mapOnPage,
        pageAgeS: Math.round(performance.now() / 1000),
      });
    };
    const stopWaiting = () => {
      clearTimeout(waitTimer);
      document.removeEventListener('visibilitychange', waitForGraphics);
    };
    const giveUp = () => {
      stopWaiting();
      const error = new MapStopped('A map lost its graphics and stopped');
      reportLoss(error, 'stopped');
      setStopped(error);
    };
    // Only visible time counts: a phone takes a hidden page's graphics, and returns them once it's shown.
    const waitForGraphics = () => {
      clearTimeout(waitTimer);
      if (document.visibilityState === 'visible') waitTimer = setTimeout(giveUp, GRAPHICS_WAIT_MS);
    };
    map.on('webglcontextlost', (event) => {
      if (loss !== null) return;
      const since = performance.now();
      const hidden = document.visibilityState !== 'visible';
      const real = event.originalEvent.isTrusted;
      const again = real && !hidden && since - recoveredAtRef.current < GRAPHICS_AGAIN_MS;
      loss = { since, hidden, again, real };
      stopWatchingLoad();
      styleLoadedRef.current = false;
      mapRef.current = null;
      setLoadedMap(null);
      // MapLibre measures itself as they return, and says it moved. On a map that never came up that isn't
      // a view anyone had, and the next one would open on it instead of on `fitBounds`.
      map.off('moveend', syncViewport);
      // It would be a white sheet, and a press on it would land somewhere nobody can see.
      map.getCanvas().style.visibility = 'hidden';
      if (again) return giveUp();
      document.addEventListener('visibilitychange', waitForGraphics);
      waitForGraphics();
    });
    map.on('webglcontextrestored', () => {
      if (loss === null) return;
      stopWaiting();
      if (loss.real && !loss.hidden) {
        recoveredAtRef.current = performance.now();
        reportLoss(new Error('A map lost its graphics and got them back'), 'recovered');
      }
      if (live) {
        const c = map.getCenter();
        lastViewRef.current = { center: [c.lng, c.lat], zoom: map.getZoom() };
      }
      setRecoveries((n) => n + 1);
    });

    return () => {
      stopWatchingLoad();
      stopWaiting();
      setStopped(null);
      styleLoadedRef.current = false;
      setLoadedMap(null);
      map.remove();
      mapRef.current = null;
      attributionRef.current = null;
      letGoOfProtocol();
    };
    // `initialCenter` / `initialZoom` / `minZoom` are deliberately absent — see `initialViewRef`.
  }, [pmtilesUrl, worldPmtilesUrl, flavor, boundsKey, fitKey, navigationControl, recoveries]);

  // The credit follows the caller in place; a re-created map took the current one at construction.
  // Keyed on the words, so a list built afresh each render with the same credits changes nothing.
  const extraKey =
    typeof extraAttribution === 'string' ? extraAttribution : (extraAttribution ?? []).join('\n');
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the credits' words, not the list's identity.
  useEffect(() => {
    attributionRef.current?.setExtraAttribution(extraAttributionRef.current);
  }, [extraKey]);

  return { containerRef, mapRef, loaded, liveMap, stopped };
}
