/**
 * The shared MapLibre shell (A02, Decision 12).
 *
 * `MapView` was the most load-bearing untested-by-design file in the web app, and the refactor that
 * split its canvas out for the lake editor made that a two-surface problem: a bug here is a bug on
 * both maps. The pure helpers it leans on (`lib/waterMap`) were already covered, but they aren't
 * where the risk is — the risk is in the imperative lifecycle, which is exactly what these exercise.
 *
 * MapLibre needs WebGL, so the `maplibre-gl` module is faked. That's a real limit and worth stating:
 * these tests pin *how the shell drives the map API*, not that MapLibre renders. Camera lock, layer
 * paint and tile loading are the library's job; when we create and destroy the map, what bounds we
 * hand it, and whether a caller's fresh array literal costs them their canvas are ours.
 */

import { contourSourceSpec } from '@skating/core';
import { act, render } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, type Mock, onTestFinished, vi } from 'vitest';

/** One fake map, recording what the shell asked of it. */
class FakeMap {
  static instances: FakeMap[] = [];
  options: Record<string, unknown>;
  handlers = new Map<string, (e?: unknown) => void>();
  controls: unknown[] = [];
  removed = false;
  /** MapLibre takes a style write only between `load` and `remove`; `liveMap` is what enforces it. */
  styleLoaded = false;
  paint = new Map<string, unknown>();
  fitted: unknown[] = [];
  resizes = 0;
  rotationDisabled: string[] = [];
  touchZoomRotate = { disableRotation: () => this.rotationDisabled.push('touch') };
  keyboard = { disableRotation: () => this.rotationDisabled.push('keyboard') };

  /** What building the next map throws: a browser with no graphics to give it. */
  static refuses: Error | null = null;

  constructor(options: Record<string, unknown>) {
    if (FakeMap.refuses !== null) throw FakeMap.refuses;
    this.options = options;
    FakeMap.instances.push(this);
  }
  on(event: string, handler: (e?: unknown) => void) {
    this.handlers.set(event, handler);
  }
  off(event: string, handler: (e?: unknown) => void) {
    if (this.handlers.get(event) === handler) this.handlers.delete(event);
  }
  /** Frames asked for: MapLibre renders (and so fires `load`) only on a frame. */
  repaints = 0;
  triggerRepaint() {
    this.repaints++;
  }
  addControl(control: unknown) {
    this.controls.push(control);
  }
  remove() {
    this.removed = true;
    this.styleLoaded = false;
  }
  fitBounds(bounds: unknown) {
    this.fitted.push(bounds);
  }
  resize() {
    this.resizes++;
  }
  /**
   * A style write. MapLibre's `_checkLoaded` **throws** before `load` and on a removed map rather
   * than no-opping, which is what turned the theme switch into the crash screen.
   */
  setPaintProperty(key: string, value: unknown) {
    if (!this.styleLoaded) throw new Error('Style is not done loading.');
    this.paint.set(key, value);
  }
  center = { lng: -73, lat: 44.5 };
  getCenter() {
    return this.center;
  }
  canvas = document.createElement('canvas');
  getCanvas() {
    return this.canvas;
  }
  getZoom() {
    return 11;
  }
  getBounds() {
    return {
      getSouth: () => 44,
      getWest: () => -73.5,
      getNorth: () => 45,
      getEast: () => -72.5,
    };
  }
  /** The sources on the map, and those of them in — what a stuck map's report reads. */
  sourcesOn = new Set<string>();
  sourcesIn = new Set<string>();
  getSource(id: string) {
    return this.sourcesOn.has(id) ? {} : undefined;
  }
  isSourceLoaded(id: string) {
    return this.sourcesIn.has(id);
  }
  isStyleLoaded() {
    return false;
  }
  areTilesLoaded() {
    return false;
  }
  loaded() {
    return false;
  }
  /** Fire `load` the way MapLibre would once the style is ready. */
  load() {
    this.styleLoaded = true;
    act(() => {
      this.handlers.get('load')?.();
    });
  }
  /**
   * MapLibre's word that the graphics went: the style is off the map by then, so a write throws. A
   * restart of its workers says the same with an event of its own making, which no browser vouches for.
   */
  loseGraphics(isTrusted = true) {
    this.styleLoaded = false;
    act(() => this.handlers.get('webglcontextlost')?.({ originalEvent: { isTrusted } }));
  }
  /** …and that they're back, with MapLibre's own copy of the style on it. It measures itself first. */
  restoreGraphics() {
    this.styleLoaded = true;
    act(() => {
      this.handlers.get('moveend')?.();
      this.handlers.get('webglcontextrestored')?.({});
    });
  }
}

const addProtocol = vi.fn();
const removeProtocol = vi.fn();

vi.mock('maplibre-gl', () => ({
  Map: FakeMap,
  addProtocol: (...args: unknown[]) => addProtocol(...args),
  removeProtocol: (...args: unknown[]) => removeProtocol(...args),
  setWorkerUrl: vi.fn(),
  // `options` is the one part of MapLibre's control the shell's extra credit is written to.
  AttributionControl: class {
    options: Record<string, unknown> = {};
  },
  NavigationControl: class {},
}));
// `pmtiles` is the real library: the shared protocol's tests resolve real archives through it. Its
// `Protocol` does nothing until a request comes, so the shell's other tests are unaffected.
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock('@sentry/tanstackstart-react', () => sentry);
/** Whether this file's deployment has a Sentry DSN — on, unless a test says otherwise. */
const sentryDsn = vi.hoisted(() => ({ set: true }));
vi.mock('./env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./env')>();
  return {
    ...actual,
    isConfigured: {
      ...actual.isConfigured,
      get sentry() {
        return sentryDsn.set;
      },
    },
  };
});

const {
  forgetMapReports,
  GRAPHICS_AGAIN_MS,
  GRAPHICS_WAIT_MS,
  LOAD_STALL_MS,
  pmtilesArchive,
  pmtilesProtocol,
  replacePmtilesArchive,
  useMapCanvas,
  mapErrorLine,
} = await import('./mapCanvas');
const { FoldedAttributionControl } = await import('./mapAttribution');
const { buildMapStyle } = await import('./waterMap');

const BOUNDS: [[number, number], [number, number]] = [
  [-73.5, 44],
  [-72.5, 45],
];

/**
 * A host that rebuilds every array-literal option on each render — which is what a real caller does.
 * `LakeEditorMap` derives its center from the body's bbox inline, so this is not a contrived case.
 */
function Host({
  tick,
  onLoad,
  flavor = 'white',
  extraAttribution,
}: {
  tick: number;
  onLoad?: (map: unknown) => void;
  flavor?: 'white' | 'dark';
  extraAttribution?: string | null;
}) {
  const { containerRef } = useMapCanvas({
    pmtilesUrl: 'pmtiles://x',
    flavor,
    extraAttribution,
    maxBounds: [
      [-73.5, 44],
      [-72.5, 45],
    ],
    initialCenter: [-73, 44.5],
    initialZoom: 11,
    minZoom: 9,
    onLoad: onLoad ?? (() => {}),
  });
  return <div ref={containerRef} data-tick={tick} />;
}

/**
 * A caller shaped like the real ones at the moment of a theme switch: `flavor` and the palette
 * derived from it change in the *same* render, so the effect that writes paint for that palette
 * re-runs in the very commit where the shell destroys one map and builds the next. Every map the
 * effect was handed is recorded.
 */
function PaintHost({ flavor, seen }: { flavor: 'white' | 'dark'; seen: (FakeMap | null)[] }) {
  const { containerRef, liveMap } = useMapCanvas({
    pmtilesUrl: 'pmtiles://x',
    flavor,
    initialCenter: [-73, 44.5],
    initialZoom: 11,
    onLoad: () => {},
  });
  const palette = `palette:${flavor}`;
  useEffect(() => {
    const map = liveMap() as FakeMap | null;
    seen.push(map);
    map?.setPaintProperty('fill-color', palette);
  }, [palette, liveMap, seen]);
  return <div ref={containerRef} />;
}

beforeEach(() => {
  FakeMap.instances = [];
  FakeMap.refuses = null;
  addProtocol.mockClear();
  removeProtocol.mockClear();
  sentry.captureException.mockClear();
  sentryDsn.set = true;
  forgetMapReports();
});

describe('useMapCanvas', () => {
  it('creates one map and hands MapLibre the caller’s camera lock', () => {
    render(<Host tick={0} />);
    expect(FakeMap.instances).toHaveLength(1);
    const map = FakeMap.instances[0];
    expect(map?.options.maxBounds).toEqual(BOUNDS);
    expect(map?.options.minZoom).toBe(9);
    expect(map?.options.center).toEqual([-73, 44.5]);
  });

  /**
   * The regression this file was written for.
   *
   * `initialCenter` is an array literal, so it is a new object on every render. While it sat in the
   * effect's dependency list, any parent state change — a finished draw, a saved banner, a Convex
   * query resolving — tore the canvas down and built a new one. That is a flicker to look at and
   * fatal to anything holding the map: the lake editor's terra-draw control attaches to the instance
   * it was given, so the editor could draw exactly one shape per page load and then silently swallow
   * every click after it.
   */
  it('does NOT re-create the map when the caller re-renders with fresh array literals', () => {
    const { rerender } = render(<Host tick={0} />);
    rerender(<Host tick={1} />);
    rerender(<Host tick={2} />);

    expect(FakeMap.instances).toHaveLength(1);
    expect(FakeMap.instances[0]?.removed).toBe(false);
  });

  it('runs the caller’s onLoad against the live map, once, inside load', () => {
    const onLoad = vi.fn();
    const { rerender } = render(<Host tick={0} onLoad={onLoad} />);
    expect(onLoad).not.toHaveBeenCalled(); // nothing may touch sources before the style is ready

    FakeMap.instances[0]?.load();
    expect(onLoad).toHaveBeenCalledTimes(1);
    expect(onLoad).toHaveBeenCalledWith(FakeMap.instances[0]);

    rerender(<Host tick={1} />);
    expect(onLoad).toHaveBeenCalledTimes(1); // and not again on every render
  });

  /**
   * North stays up. Rotation has four separate entry points in MapLibre — right-drag, two-finger
   * twist, shift+arrows, and pitch-with-rotate — and disabling three of them is the same as
   * disabling none, because the map ends up spun either way and `showCompass: false` leaves nothing
   * on screen to undo it with. Hence one test covering all four rather than a spot check.
   */
  it('locks the camera to north on every rotation path', () => {
    render(<Host tick={0} />);
    const map = FakeMap.instances[0];
    expect(map?.options.dragRotate).toBe(false);
    expect(map?.options.pitchWithRotate).toBe(false);
    expect(map?.options.touchPitch).toBe(false);
    expect(map?.rotationDisabled).toEqual(['touch', 'keyboard']);
  });

  /**
   * The credits are the folded control, never MapLibre's default one: `attributionControl: false`
   * keeps the default (uncompacted, expanded) one off, and `FoldedAttributionControl` is what goes
   * on instead. How it folds is pinned against the real MapLibre control in `mapAttribution.test`.
   */
  it('credits the map with the folded attribution control, not the default one', () => {
    render(<Host tick={0} />);
    const map = FakeMap.instances[0];
    expect(map?.options.attributionControl).toBe(false);
    expect(map?.controls.filter((c) => c instanceof FoldedAttributionControl)).toHaveLength(1);
  });

  /**
   * A credit no source declares (the skater map's contours') goes into the folded control's own
   * slot, follows the caller in place — a changed credit is not a reason to rebuild the map — and a
   * map re-created for a theme switch starts from the current one. How the control shows it is
   * pinned against the real MapLibre control in `mapAttribution.test`.
   */
  it('hands the folded control the caller’s extra credit and keeps it current, in place', () => {
    const credit = () => {
      const control = FakeMap.instances
        .at(-1)
        ?.controls.find((c) => c instanceof FoldedAttributionControl) as InstanceType<
        typeof FoldedAttributionControl
      >;
      return control.options.customAttribution;
    };
    const { rerender } = render(<Host tick={0} />);
    expect(credit()).toBeUndefined();
    rerender(<Host tick={0} extraAttribution="5 ft contours, surveyed by NH GRANIT." />);
    expect(credit()).toBe('5 ft contours, surveyed by NH GRANIT.');
    expect(FakeMap.instances).toHaveLength(1);
    rerender(
      <Host tick={0} flavor="dark" extraAttribution="5 ft contours, surveyed by NH GRANIT." />,
    );
    expect(FakeMap.instances).toHaveLength(2);
    expect(credit()).toBe('5 ft contours, surveyed by NH GRANIT.');
    rerender(<Host tick={0} flavor="dark" extraAttribution={null} />);
    expect(credit()).toBeUndefined();
    expect(FakeMap.instances).toHaveLength(2);
  });

  /**
   * The map's height now comes from the flex layout rather than a fixed `75vh`, and MapLibre sizes
   * its canvas once in the constructor — falling back to 400×300 if the container measured zero at
   * that instant, with only a `ResizeObserver` (which fires on *changes*) to correct it. The
   * re-measure on load is the guard, and it is invisible from the outside, so it is pinned here.
   */
  it('re-measures the container on load', () => {
    render(<Host tick={0} />);
    expect(FakeMap.instances[0]?.resizes).toBe(0);
    FakeMap.instances[0]?.load();
    expect(FakeMap.instances[0]?.resizes).toBe(1);
  });

  /**
   * The theme-switch crash (B03 §8.5).
   *
   * `loaded` is React state, so an effect body reads the value from the render that scheduled it —
   * while `mapRef` is mutated during the commit. A theme switch changes `flavor` and the caller's
   * palette in one render, so the cleanup that removed the old map and the body that built the new
   * one both ran in a commit where `loaded` still said `true`: the caller's paint effect, whose
   * deps had changed in that same render, wrote to a map whose style had not loaded. MapLibre
   * throws `Style is not done loading.` there, and the error boundary turned that into the crash
   * screen — the whole app, for picking Dark from the account menu.
   *
   * So the contract is `liveMap()`, not the pair: it is never a map that cannot be written to.
   */
  it('hands a caller no map at all while one is being swapped for the theme', () => {
    const seen: (FakeMap | null)[] = [];
    const { rerender } = render(<PaintHost flavor="white" seen={seen} />);
    FakeMap.instances[0]?.load();
    expect(seen.at(-1)).toBe(FakeMap.instances[0]);

    rerender(<PaintHost flavor="dark" seen={seen} />);
    expect(FakeMap.instances).toHaveLength(2); // the switch re-created it, as it always has
    expect(seen.at(-1)).toBeNull(); // and not the new, unloaded map

    FakeMap.instances[1]?.load();
    expect(seen.at(-1)).toBe(FakeMap.instances[1]); // re-applied once it can take a write
  });

  /**
   * The hang after a theme switch (every flip in headless Chromium, and seen by the founder in a
   * real browser): MapLibre fires `load` from a rendered frame once the style and every source are
   * in. A source whose metadata fails (an archive the browser refuses) is marked loaded with an `error`
   * and **no** data event, so nothing asks for another frame: when that failure is the last thing
   * the style waits on and lands after the last frame, `load` never fires — the map sits drawn but
   * never live, so the console's layers and chrome never arrive. One frame asked for on an error
   * before `load` lets the map see it is loaded.
   */
  it('asks for a frame when a source fails before load, so load still comes', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Host tick={0} />);
    const map = FakeMap.instances[0] as FakeMap;
    const error = new Error('Failed to fetch');
    map.handlers.get('error')?.({ type: 'error', error });
    expect(map.repaints).toBe(1);
    // Listening takes MapLibre's own logging away, so the shell logs it, with its words pulled out.
    expect(logged).toHaveBeenCalledWith('Map error: Failed to fetch', error);
    // Once loaded the frames are MapLibre's own business again.
    map.load();
    map.handlers.get('error')?.({ type: 'error', error });
    expect(map.repaints).toBe(1);
    expect(logged).toHaveBeenCalledTimes(2);
    logged.mockRestore();
  });

  it('tears the map down on unmount and releases the pmtiles protocol', () => {
    const { unmount } = render(<Host tick={0} />);
    expect(addProtocol).toHaveBeenCalledTimes(1);
    unmount();
    expect(FakeMap.instances[0]?.removed).toBe(true);
    expect(removeProtocol).toHaveBeenCalledTimes(1);
  });

  describe('a map the browser won’t build', () => {
    const refused = (name: string) =>
      Object.assign(new Error('no'), { name, statusMessage: 'GPU access is disabled' });
    const attempt = (error: Error) => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => logged.mockRestore());
      FakeMap.refuses = error;
      expect(() => render(<Host tick={0} />)).toThrow(error);
    };

    it('goes to Sentry with the browser’s own reason, when it gave no graphics', () => {
      const error = refused('GPUInitializationError');
      attempt(error);
      expect(sentry.captureException).toHaveBeenCalledExactlyOnceWith(error, {
        tags: { map: 'no-graphics' },
        extra: expect.objectContaining({ statusMessage: 'GPU access is disabled' }),
      });
    });

    it('leaves any other error to the boundary that catches it, and sends none with no DSN', () => {
      attempt(refused('TypeError'));
      sentryDsn.set = false;
      attempt(refused('GPUInitializationError'));
      expect(sentry.captureException).not.toHaveBeenCalled();
    });

    it('gives the pmtiles protocol back, so the next map registers its own', () => {
      attempt(refused('GPUInitializationError'));
      expect(removeProtocol).toHaveBeenCalledTimes(1);
      FakeMap.refuses = null;
      const { unmount } = render(<Host tick={0} />);
      expect(addProtocol).toHaveBeenCalledTimes(2);
      unmount();
      expect(removeProtocol).toHaveBeenCalledTimes(2);
    });
  });

  /**
   * `addProtocol`/`removeProtocol` are global to maplibre-gl rather than per-map, so an unmount that
   * unregisters unconditionally would break a map still on screen. Refcounted.
   */
  it('keeps the pmtiles protocol registered while a second map is still up', () => {
    const first = render(<Host tick={0} />);
    const second = render(<Host tick={0} />);
    expect(addProtocol).toHaveBeenCalledTimes(1); // registered once, not per map

    first.unmount();
    expect(removeProtocol).not.toHaveBeenCalled(); // the second map still needs it

    second.unmount();
    expect(removeProtocol).toHaveBeenCalledTimes(1);
  });
});

/**
 * A map that never goes live (B05-2: after a theme switch, three times early in one session, never
 * reproduced in hundreds of flips since). The shell can't say why ahead of time, so the stuck map
 * says what it is waiting on: each source, the style and its sprite, the tiles, and whether
 * MapLibre would already call itself loaded (then only a frame was missing).
 */
describe('a map that never fires load', () => {
  let warned: ReturnType<typeof vi.spyOn>;
  // Restored after each test, not at the end of one, so a failed assertion can't leave the page
  // hidden for the next.
  let visibility: Mock<() => DocumentVisibilityState>;
  beforeEach(() => {
    vi.useFakeTimers();
    warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  });
  afterEach(() => {
    vi.useRealTimers();
    warned.mockRestore();
    visibility.mockRestore();
  });

  /** The page hidden or shown, as the browser says so. */
  const setVisibility = (state: DocumentVisibilityState) => {
    visibility.mockReturnValue(state);
    document.dispatchEvent(new Event('visibilitychange'));
  };

  const sourceIds = Object.keys(buildMapStyle({ regionUrl: 'pmtiles://x' }).sources);

  it('says what it waits on after the stall time, and goes to Sentry once a page', () => {
    expect(sourceIds.length).toBeGreaterThan(1);
    const [stuck, ...rest] = sourceIds as [string, ...string[]];
    const { rerender } = render(<Host tick={0} />);
    const first = FakeMap.instances[0] as FakeMap;
    for (const id of sourceIds) first.sourcesOn.add(id);
    for (const id of rest) first.sourcesIn.add(id);

    vi.advanceTimersByTime(LOAD_STALL_MS - 1);
    expect(warned).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    const stall = {
      sources: Object.fromEntries([[stuck, 'loading'], ...rest.map((id) => [id, 'loaded'])]),
      styleLoaded: false,
      tilesLoaded: false,
      mapLoaded: false,
      recreated: false,
      mapOnPage: 1,
      errorsBeforeLoad: 0,
      pageAgeS: expect.any(Number),
      online: expect.any(Boolean),
    };
    expect(warned).toHaveBeenCalledWith('A map never fired load', stall);
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
    expect(sentry.captureException).toHaveBeenCalledWith(expect.any(Error), {
      level: 'warning',
      tags: { map: 'load-stall' },
      extra: stall,
    });

    // The theme switch re-creates it; the new one sticks too, before any source is on it — where
    // MapLibre calls its tiles all in (it has none to wait on), and the report must not.
    rerender(<Host tick={0} flavor="dark" />);
    (FakeMap.instances[1] as FakeMap).areTilesLoaded = () => true;
    vi.advanceTimersByTime(LOAD_STALL_MS);
    expect(warned).toHaveBeenLastCalledWith(
      'A map never fired load',
      expect.objectContaining({
        sources: Object.fromEntries(sourceIds.map((id) => [id, 'absent'])),
        tilesLoaded: false,
        recreated: true,
        mapOnPage: 2,
      }),
    );
    expect(sentry.captureException).toHaveBeenCalledTimes(1); // once a page
  });

  it('says nothing for a map that went live, or was taken down first', () => {
    render(<Host tick={0} />);
    FakeMap.instances[0]?.load();
    const other = render(<Host tick={0} />);
    other.unmount();
    // Neither restarts its clock when the page is shown again.
    setVisibility('hidden');
    setVisibility('visible');
    vi.advanceTimersByTime(LOAD_STALL_MS * 3);
    expect(warned).not.toHaveBeenCalled();
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it('counts only visible time, from zero each time the page is shown', () => {
    render(<Host tick={0} />);
    vi.advanceTimersByTime(LOAD_STALL_MS / 3);
    setVisibility('hidden'); // MapLibre draws no frames now, so has nothing to fire load from
    vi.advanceTimersByTime(LOAD_STALL_MS * 2);
    expect(warned).not.toHaveBeenCalled();
    // Shown again: a whole stall time from here, not what was left of an earlier one.
    setVisibility('visible');
    vi.advanceTimersByTime(LOAD_STALL_MS - 1);
    expect(warned).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(warned).toHaveBeenCalledTimes(1);
  });

  it('starts no clock for a map built while the page is hidden until it is shown', () => {
    visibility.mockReturnValue('hidden');
    render(<Host tick={0} />);
    vi.advanceTimersByTime(LOAD_STALL_MS * 3);
    expect(warned).not.toHaveBeenCalled();
    setVisibility('visible');
    vi.advanceTimersByTime(LOAD_STALL_MS);
    expect(warned).toHaveBeenCalledTimes(1);
  });

  it('counts the errors MapLibre raised before load — a failed source still reads loaded', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => logged.mockRestore());
    render(<Host tick={0} />);
    const map = FakeMap.instances[0] as FakeMap;
    map.handlers.get('error')?.({ type: 'error', error: new Error('Failed to fetch') });
    map.handlers.get('error')?.({ type: 'error', error: new Error('Failed to fetch') });
    vi.advanceTimersByTime(LOAD_STALL_MS);
    expect(warned).toHaveBeenCalledWith(
      'A map never fired load',
      expect.objectContaining({ errorsBeforeLoad: 2 }),
    );
  });

  it('logs a stuck map but sends nothing where Sentry has no DSN', () => {
    sentryDsn.set = false;
    render(<Host tick={0} />);
    vi.advanceTimersByTime(LOAD_STALL_MS);
    expect(warned).toHaveBeenCalledTimes(1);
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it('answers even when MapLibre throws on a question', () => {
    render(<Host tick={0} />);
    const map = FakeMap.instances[0] as FakeMap;
    map.sourcesOn.add(sourceIds[0] as string);
    map.isSourceLoaded = () => {
      throw new Error('There is no source with ID');
    };
    vi.advanceTimersByTime(LOAD_STALL_MS);
    expect(warned).toHaveBeenCalledWith(
      'A map never fired load',
      expect.objectContaining({
        sources: expect.objectContaining({ [sourceIds[0] as string]: 'loading' }),
      }),
    );
  });
});

// ── The shared protocol (B05-2) ──────────────────────────────────────────────────────────────────

/** Unsigned LEB128, as PMTiles directories are written. */
function varint(n: number): number[] {
  const out: number[] = [];
  let v = n;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 0x80);
  }
  out.push(v);
  return out;
}

/**
 * A real PMTiles v3 archive holding one uncompressed tile at 0/0/0 — enough for `pmtiles` to read
 * a header and a root directory and serve a tile, exactly as it reads the basemap's on R2.
 */
function fakeArchive(o: { tileType: 1 | 4; minZoom: number; maxZoom: number; tile: number[] }) {
  // One entry: tile id 0, a run of 1, the tile's length, at offset 0 (written as offset + 1).
  const root = [...varint(1), ...varint(0), ...varint(1), ...varint(o.tile.length), ...varint(1)];
  const header = new DataView(new ArrayBuffer(127));
  [...'PMTiles'].forEach((c, i) => {
    header.setUint8(i, c.charCodeAt(0));
  });
  header.setUint8(7, 3);
  const u64 = (at: number, n: number) => header.setBigUint64(at, BigInt(n), true);
  const data = 127 + root.length;
  u64(8, 127); // root directory
  u64(16, root.length);
  u64(24, data); // no metadata
  u64(32, 0);
  u64(40, data); // no leaves
  u64(48, 0);
  u64(56, data); // tile data
  u64(64, o.tile.length);
  u64(72, 1);
  u64(80, 1);
  u64(88, 1);
  header.setUint8(96, 1); // clustered
  header.setUint8(97, 1); // internal compression: none
  header.setUint8(98, 1); // tile compression: none
  header.setUint8(99, o.tileType);
  header.setUint8(100, o.minZoom);
  header.setUint8(101, o.maxZoom);
  header.setInt32(102, -80e7, true);
  header.setInt32(106, 40e7, true);
  header.setInt32(110, -66e7, true);
  header.setInt32(114, 48e7, true);
  return new Uint8Array([...new Uint8Array(header.buffer), ...root, ...o.tile]);
}

const BASEMAP = 'https://tiles.example/dev/northeast.pmtiles';
const BATHYMETRY = 'https://tiles.example/dev/bathymetry.pmtiles';
const AERIAL = 'https://imagery.example/dev/naip/naip-summer-20261212.pmtiles';
const BASEMAP_TILE = [1, 2, 3, 4];
const BATHYMETRY_TILE = [9, 8, 7];
const AERIAL_TILE = [0x52, 0x49, 0x46, 0x46];

/**
 * The archives served with HTTP Range, as R2 serves them, and every read recorded. `failNext`
 * makes an archive's next read answer 503 — a dropped request.
 */
function serveArchives() {
  const files = new Map<string, Uint8Array>([
    [BASEMAP, fakeArchive({ tileType: 1, minZoom: 0, maxZoom: 15, tile: BASEMAP_TILE })],
    [BATHYMETRY, fakeArchive({ tileType: 1, minZoom: 0, maxZoom: 14, tile: BATHYMETRY_TILE })],
    [AERIAL, fakeArchive({ tileType: 4, minZoom: 0, maxZoom: 17, tile: AERIAL_TILE })],
  ]);
  const reads: { url: string; range: string }[] = [];
  const failing = new Set<string>();
  vi.stubGlobal('fetch', async (url: string, init: { headers: Headers }) => {
    const range = init.headers.get('range') ?? '';
    reads.push({ url, range });
    if (failing.delete(url)) return { status: 503, headers: new Headers() };
    const file = files.get(url);
    if (file === undefined) return { status: 404, headers: new Headers() };
    const [from, to] = range.replace('bytes=', '').split('-').map(Number) as [number, number];
    const body = file.slice(from, to + 1);
    return {
      status: 206,
      headers: new Headers({ 'Content-Length': String(body.length) }),
      arrayBuffer: async () => body.buffer,
    };
  });
  return {
    /** Header reads (the 16 KB at offset 0) of one archive so far. */
    headerReads: (url: string) =>
      reads.filter((r) => r.url === url && r.range === 'bytes=0-16383').length,
    failNext: (url: string) => failing.add(url),
  };
}

type Handler = (
  params: { url: string; type: string },
  abort: AbortController,
) => Promise<{ data: unknown }>;

/** What MapLibre calls for a `pmtiles://` request: the handler the shell registered. */
const registered = (): Handler => addProtocol.mock.calls.at(-1)?.[1] as Handler;
const tileJson = (url: string) => registered()({ url, type: 'json' }, new AbortController());
const tileAt = (url: string) =>
  registered()({ url: `${url}/0/0/0`, type: 'arrayBuffer' }, new AbortController());

describe('the shared pmtiles protocol', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is one protocol for every map on the page, dropped with the last and fresh for the next', () => {
    expect(pmtilesProtocol()).toBeNull();
    expect(pmtilesArchive(AERIAL)).toBeNull();
    expect(replacePmtilesArchive(AERIAL)).toBeNull();

    const first = render(<Host tick={0} />);
    const shared = pmtilesProtocol();
    expect(shared).not.toBeNull();
    const second = render(<Host tick={0} />);
    expect(pmtilesProtocol()).toBe(shared); // the second map reads through the same instance
    expect(addProtocol).toHaveBeenCalledTimes(1);
    expect(addProtocol).toHaveBeenCalledWith('pmtiles', shared?.tile);

    first.unmount();
    expect(pmtilesProtocol()).toBe(shared); // still registered for the map on screen
    second.unmount();
    expect(pmtilesProtocol()).toBeNull();
    expect(removeProtocol).toHaveBeenCalledTimes(1);

    render(<Host tick={0} />);
    const next = pmtilesProtocol();
    expect(next).not.toBeNull();
    expect(next).not.toBe(shared); // nothing of the last page's archives survives
    expect(addProtocol).toHaveBeenLastCalledWith('pmtiles', next?.tile);
  });

  it('is dropped and rebuilt by a theme switch on the only map, as it always was', () => {
    const { rerender } = render(<Host tick={0} />);
    const before = pmtilesProtocol();
    rerender(<Host tick={0} flavor="dark" />);
    expect(removeProtocol).toHaveBeenCalledTimes(1);
    expect(addProtocol).toHaveBeenCalledTimes(2);
    expect(pmtilesProtocol()).not.toBe(before);
    expect(addProtocol).toHaveBeenLastCalledWith('pmtiles', pmtilesProtocol()?.tile);
  });

  /**
   * The skater map's two archives, by the URLs its style actually writes (`buildMapStyle`'s region
   * source, core's `contourSourceSpec`), resolve through the one registered handler: their headers
   * become the sources' zoom ranges, their tiles come back, and each header is read once however
   * many requests ask for it.
   */
  it('resolves the basemap and the bathymetry archive through the registered handler', async () => {
    const served = serveArchives();
    render(<Host tick={0} />);
    render(<Host tick={0} />);
    const style = buildMapStyle({ regionUrl: BASEMAP, flavor: 'white' });
    const basemapSource = (style.sources.protomaps as { url: string }).url;
    const contourSource = contourSourceSpec(BATHYMETRY).url;

    expect((await tileJson(basemapSource)).data).toMatchObject({
      tiles: [`${basemapSource}/{z}/{x}/{y}`],
      minzoom: 0,
      maxzoom: 15,
    });
    expect((await tileJson(contourSource)).data).toMatchObject({ minzoom: 0, maxzoom: 14 });
    expect(new Uint8Array((await tileAt(basemapSource)).data as Uint8Array)).toEqual(
      new Uint8Array(BASEMAP_TILE),
    );
    expect(new Uint8Array((await tileAt(contourSource)).data as Uint8Array)).toEqual(
      new Uint8Array(BATHYMETRY_TILE),
    );
    await tileJson(basemapSource);
    expect(served.headerReads(BASEMAP)).toBe(1);
    expect(served.headerReads(BATHYMETRY)).toBe(1);
    // The instances MapLibre read through are the ones a caller can reach.
    expect(pmtilesProtocol()?.get(BASEMAP)).toBe(pmtilesArchive(BASEMAP));
  });

  it('hands a caller the very instance MapLibre reads, so a warmed header is read once', async () => {
    const served = serveArchives();
    render(<Host tick={0} />);
    const archive = pmtilesArchive(AERIAL);
    expect(pmtilesArchive(AERIAL)).toBe(archive); // got, not made again
    expect((await archive?.getHeader())?.maxZoom).toBe(17);
    await tileJson(`pmtiles://${AERIAL}`);
    expect(new Uint8Array((await tileAt(`pmtiles://${AERIAL}`)).data as Uint8Array)).toEqual(
      new Uint8Array(AERIAL_TILE),
    );
    expect(served.headerReads(AERIAL)).toBe(1);
  });

  /**
   * Why the protocol had to be reachable: `pmtiles` keeps a rejected header read for the life of the
   * archive's instance, so a failed first read fails every later request without asking again. A
   * fresh instance on the registered protocol is the only retry — and it must not cost any other
   * archive its cache.
   */
  it('replaces one archive’s failed instance and leaves every other archive’s cache alone', async () => {
    const served = serveArchives();
    render(<Host tick={0} />);
    const basemapSource = `pmtiles://${BASEMAP}`;
    const contourSource = contourSourceSpec(BATHYMETRY).url;
    await tileJson(basemapSource);
    await tileJson(contourSource);
    const basemap = pmtilesProtocol()?.get(BASEMAP);
    const bathymetry = pmtilesProtocol()?.get(BATHYMETRY);

    served.failNext(AERIAL);
    await expect(tileJson(`pmtiles://${AERIAL}`)).rejects.toThrow(/503/);
    // The library's cache: the rejection is kept and nothing is asked again.
    await expect(tileJson(`pmtiles://${AERIAL}`)).rejects.toThrow(/503/);
    expect(served.headerReads(AERIAL)).toBe(1);

    const failed = pmtilesProtocol()?.get(AERIAL);
    const fresh = replacePmtilesArchive(AERIAL);
    expect(fresh).not.toBe(failed);
    expect(pmtilesProtocol()?.get(AERIAL)).toBe(fresh);
    expect((await tileJson(`pmtiles://${AERIAL}`)).data).toMatchObject({ maxzoom: 17 });
    expect(served.headerReads(AERIAL)).toBe(2);

    // The others kept their instances and their cached headers: no read of either again.
    expect(pmtilesProtocol()?.get(BASEMAP)).toBe(basemap);
    expect(pmtilesProtocol()?.get(BATHYMETRY)).toBe(bathymetry);
    await tileJson(basemapSource);
    await tileAt(contourSource);
    expect(served.headerReads(BASEMAP)).toBe(1);
    expect(served.headerReads(BATHYMETRY)).toBe(1);
  });
});

describe('a map that loses its graphics', () => {
  let visibility: Mock<() => DocumentVisibilityState>;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const setVisibility = (state: DocumentVisibilityState) => {
    visibility.mockReturnValue(state);
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  /** What the caller has been handed since: its maps, and whether it has been told the map stopped. */
  function show(over: Partial<Parameters<typeof useMapCanvas>[0]> = {}) {
    const maps: (FakeMap | null)[] = [];
    const now: { stopped: Error | null; held: unknown } = { stopped: null, held: null };
    function Caller() {
      const { containerRef, mapRef, liveMap, stopped } = useMapCanvas({
        pmtilesUrl: 'pmtiles://x',
        flavor: 'white',
        initialCenter: [-73, 44.5],
        initialZoom: 11,
        onLoad: () => {},
        ...over,
      });
      now.stopped = stopped;
      useEffect(() => {
        const map = liveMap() as FakeMap | null;
        maps.push(map);
        now.held = mapRef.current;
        map?.setPaintProperty('fill-color', 'blue');
      }, [liveMap, mapRef]);
      return <div ref={containerRef} />;
    }
    const { unmount } = render(<Caller />);
    return { maps, now, unmount };
  }
  const newest = () => FakeMap.instances.at(-1) as FakeMap;
  const sent = () => sentry.captureException.mock.calls.map(([error, about]) => ({ error, about }));

  it('is let go of as they go, and built again where it was when they return', () => {
    const { maps, now } = show({ fitBounds: BOUNDS });
    const first = newest();
    first.load();
    expect(maps.at(-1)).toBe(first);

    first.loseGraphics();
    expect(maps.at(-1)).toBeNull();
    expect(now.held).toBeNull(); // and nobody reaches it by the ref, either
    expect(first.canvas.style.visibility).toBe('hidden');
    expect(FakeMap.instances).toHaveLength(1);

    first.center = { lng: -72.2, lat: 43.6 }; // moved since the last `moveend`
    first.restoreGraphics();
    expect(first.removed).toBe(true);
    expect(FakeMap.instances).toHaveLength(2);
    expect(newest().options.center).toEqual([-72.2, 43.6]);
    newest().load();
    expect(maps.at(-1)).toBe(newest());
    expect(newest().paint.get('fill-color')).toBe('blue');
    expect(newest().fitted).toEqual([]); // the view it had, not the one it opened on

    wait(GRAPHICS_WAIT_MS * 2);
    expect(now.stopped).toBeNull();
    expect(sent()).toEqual([
      {
        error: expect.any(Error),
        about: {
          level: 'warning',
          tags: { map: 'graphics-lost', outcome: 'recovered' },
          extra: expect.objectContaining({
            again: false,
            hidden: false,
            wasLive: true,
            mapOnPage: 1,
          }),
        },
      },
    ]);
  });

  it('frames what it was asked to when they went before it had come up', () => {
    show({ fitBounds: BOUNDS });
    newest().loseGraphics();
    newest().restoreGraphics();
    newest().load();
    expect(newest().fitted).toEqual([BOUNDS]);
  });

  it('has stopped once it has waited long enough, and tells Sentry with the error it hands over', () => {
    const { now } = show();
    newest().load();
    newest().loseGraphics();
    wait(GRAPHICS_WAIT_MS - 1);
    expect(now.stopped).toBeNull();
    wait(1);
    expect(now.stopped).toMatchObject({ name: 'MapStopped' });
    expect(sent()).toEqual([
      {
        // The one the boundary is handed, which it leaves to this report (`MapBoundary`).
        error: now.stopped,
        about: {
          tags: { map: 'graphics-lost', outcome: 'stopped' },
          extra: expect.objectContaining({ afterS: GRAPHICS_WAIT_MS / 1000 }),
        },
      },
    ]);
    // A map whose caller left it there is still built again if they ever come back.
    newest().restoreGraphics();
    expect(FakeMap.instances).toHaveLength(2);
    expect(now.stopped).toBeNull();
  });

  it('waits only while the page is shown: a phone takes a hidden page’s graphics', () => {
    const { now } = show();
    newest().load();
    setVisibility('hidden');
    newest().loseGraphics();
    wait(GRAPHICS_WAIT_MS * 10);
    expect(now.stopped).toBeNull();
    setVisibility('visible');
    wait(GRAPHICS_WAIT_MS - 1);
    newest().restoreGraphics();
    newest().load();
    expect(sent()).toEqual([]); // nothing anyone saw

    // Back and forth all day long is no reason to stop, either.
    setVisibility('hidden');
    newest().loseGraphics();
    setVisibility('visible');
    expect(now.stopped).toBeNull();
    // Shown, and never given them back: that one stopped.
    wait(GRAPHICS_WAIT_MS);
    expect(now.stopped).not.toBeNull();
    expect(sent()[0]?.about.extra).toMatchObject({ hidden: true });
  });

  it('stops at once when it loses them again soon after getting them back', () => {
    const { now } = show();
    newest().load();
    newest().loseGraphics();
    newest().restoreGraphics();
    newest().load();
    wait(GRAPHICS_AGAIN_MS - 1);
    newest().loseGraphics();
    expect(now.stopped).not.toBeNull();
    expect(sent().at(-1)?.about.extra).toMatchObject({ outcome: 'stopped', again: true });
  });

  it('waits again when the page was put away in between, however soon that was', () => {
    // A phone's word that it took them can come once the page is back, as if it had been in plain sight.
    const { now } = show();
    for (let trip = 0; trip < 3; trip++) {
      newest().load();
      setVisibility('hidden');
      setVisibility('visible');
      newest().loseGraphics();
      expect(now.stopped).toBeNull();
      newest().restoreGraphics();
    }
  });

  it('goes back to waiting once it has kept them a while', () => {
    const { now } = show();
    newest().load();
    newest().loseGraphics();
    newest().restoreGraphics();
    newest().load();
    wait(GRAPHICS_AGAIN_MS);
    newest().loseGraphics();
    expect(now.stopped).toBeNull();
  });

  it('is built again, and nothing more, when MapLibre restarts its workers', () => {
    const { maps, now } = show();
    for (let restart = 0; restart < 2; restart++) {
      newest().load();
      newest().loseGraphics(false);
      newest().restoreGraphics();
    }
    newest().load();
    expect(maps.at(-1)).toBe(FakeMap.instances[2]);
    expect(now.stopped).toBeNull();
    expect(sent()).toEqual([]);
  });

  it('says each way it can end once a page, and nothing where Sentry has no DSN', () => {
    const lose = () => {
      show();
      newest().load();
      newest().loseGraphics();
      wait(GRAPHICS_WAIT_MS);
    };
    sentryDsn.set = false;
    lose();
    expect(sent()).toHaveLength(0);
    sentryDsn.set = true;
    lose();
    lose();
    expect(sent()).toHaveLength(1);
  });

  it('is not waited on once it has been taken down', () => {
    const { unmount } = show();
    newest().load();
    newest().loseGraphics();
    unmount();
    wait(GRAPHICS_WAIT_MS * 2);
    setVisibility('visible');
    wait(GRAPHICS_WAIT_MS * 2);
    expect(sent()).toEqual([]);
  });

  it('takes a second word of the same loss, or of a return it never lost, as nothing', () => {
    show();
    newest().load();
    newest().restoreGraphics();
    expect(FakeMap.instances).toHaveLength(1);
    newest().loseGraphics();
    wait(GRAPHICS_WAIT_MS - 1);
    newest().loseGraphics(); // doesn't start the wait over
    wait(1);
    expect(sent()).toHaveLength(1);
  });
});

describe('mapErrorLine', () => {
  it('says what a worker’s error says, which the console writes as a bare "Error"', () => {
    // How MapLibre rebuilds an error that came out of its worker: no class of its own, and no trace.
    const fromWorker = Object.assign(Object.create(Error.prototype), { message: 'Bad tile' });
    expect(mapErrorLine({ error: fromWorker, sourceId: 'region' })).toBe(
      'Map error (region): Bad tile',
    );
  });

  it('names the kind when there are no words, and says so when there is neither', () => {
    expect(mapErrorLine({ error: new RangeError() })).toBe('Map error: RangeError');
    expect(mapErrorLine({ error: undefined })).toBe('Map error: no reason given');
  });
});
