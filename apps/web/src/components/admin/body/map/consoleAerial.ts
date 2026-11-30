import * as Sentry from '@sentry/tanstackstart-react';
import type { NaipCreditRange } from '@skating/core';
import type * as maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';

import { env, isConfigured } from '@/lib/env';
import { pmtilesArchive, replacePmtilesArchive } from '@/lib/mapCanvas';
import { FREEZE_UP_LAYER_PREFIX } from '../../../imageryLayers';
import { AERIAL_LOAD_WORDS } from '../consoleWords';
import { rasterAnchor } from './glLayers';
import {
  addSummerAerial,
  creditOf,
  loadNaipIndex,
  NaipIndexRefused,
  removeSummerAerial,
  SUMMER_AERIAL_SOURCE,
  SUMMER_AERIAL_START,
  type SummerAerialArchive,
  type SummerAerialEvent,
  type SummerAerialLoad,
  summerAerialArchive,
  summerAerialAvailable,
  summerAerialCredit,
  summerAerialStep,
  tileKey,
  tilesUnder,
} from './summerAerial';

/**
 * **The console map's summer aerial** — NAIP (0.3–0.6 m, flown leaf-on), read from our own region
 * archive (`summerAerial`), **unmasked**: the whole view, not clipped to the lake, so an operator
 * reads the ground round the shore (where a put-in sits, whether a mark is on the water) and the
 * shore itself. One layer for every console map — the Body console's (a rack switch on every tab)
 * and every embed that draws it — through one hook, `useSummerAerial`, which `useBodyMapCanvas`
 * calls. What the console adds to a raster source:
 *
 * - **Its own band.** The photograph goes where the console's layer contract (`MAP_BANDS`) puts a
 *   raster: over the body's fill, under the hazard fields and every line, so the shore and the
 *   marks draw on it. Under any winter pass already up (Imagery's), never over it.
 * - **Never undated** (D318). The layer is added only once the archive's date index and its header
 *   have both loaded; the credit dates the cells under the view. An index or header that fails is
 *   the layer failing — nothing draws — never a photograph without its date.
 * - **Full color, lightly dimmed** ({@link AERIAL_PAINT}): the layer is there to place and check
 *   marks against the real ground, so the photograph has to read as one. It takes the top off the
 *   brightest pixels, a short step toward the dark map's ground.
 * - **Under the dark map's inks in either theme** (`mapInks`): a photograph is dark ground, so
 *   while it is on, the map draws its own lines and words light on dark over a dark ground; the
 *   marks and the chrome on their plates keep the page's theme.
 *
 * NAIP is a summer photograph on a two-to-three-year cycle. It is never evidence about ice, and
 * nothing here says otherwise: its credit names the program and the months it was flown.
 */

/**
 * The photograph's paint — MapLibre's raster adjustments: full color (no saturation change), its
 * brightest pixel 0.85 of full, a quarter of the way the gray paint it replaced went (founder,
 * 2026-11-25: that read as "super faded out"). One paint in both themes, since the inks over it
 * are the dark map's in both (`mapInks`, founder, 2026-11-26): lifting its shadows instead (the
 * light theme's old floor, 0.15) would gray the ground under light lines — the shore's `fg1` then
 * holds 1.5–1.8:1 against the photograph's brightest twentieth and 2.5–2.8:1 at its median, where
 * this paint holds 3.2–3.4:1 and 4.6–5.1:1 on our archive (below).
 *
 * What it leaves the inks, measured on Mascoma and Groton over our own archive (B05-2, 2026-11-30:
 * `naip-summer-20261130`, both lakes' NAIP June 2023 cells; the rendered console at 1440 × 900,
 * every overlay hidden, the map's pixels — the same in both themes, since the inks and the paint
 * are):
 *
 * - **The shore's `fg1` against the photograph as a whole:** 3.2–3.4:1 against its brightest
 *   twentieth, 4.6–5.1:1 against its median (USGS's render of the same flight: 2.3–3.0:1 and
 *   4.3–5.0:1). The gray paint held 6.8–8.0:1 at that twentieth.
 * - **Beside the shore** (2–6 px off the line): 6.3:1 (Mascoma) and 6.7:1 (Groton) at the median,
 *   3.5:1 and 3.3:1 at the worst tenth.
 * - **The quieter `fg2`** (bays, dividers, tracks): 1.8–2.0:1 against that twentieth, 2.7–2.9:1 at
 *   the median; 3.6–3.9:1 at the median beside the shore.
 * - **Over bright ground** (the same measure on Spy Pond's roofs, Nantucket's Long Pond's sand and
 *   Congamond's sand pit and fields): `fg1` 2.1–2.2:1 against the brightest twentieth, 4.4–5.4:1 at
 *   the median, 2.1–2.5:1 at the worst tenth beside the shore — a step under the reference lakes.
 * - **The words, against the ground in their own boxes (median, worst tenth; USGS's pictures of the
 *   June 2023 flight, not re-taken):** the scene's labels 3.4:1 and 1.6:1, the graticule's 1.8:1
 *   and 1.5:1 — under the 4.5:1 text wants. The credit reads on the rack's plate in the Body
 *   console (founder, 2026-11-27). The scale (and an embed's credit) is drawn bare and ringed in the
 *   dark ground (`map-halo`): 7.8:1 against its ring; against the photograph within 2 px of the ink
 *   5.9:1 at the median and 2.1:1 at the worst 5% (bare, 2.4:1 and 1.5:1); in its whole box 3.3:1
 *   and 1.7:1 — over the NAIP cells of Mascoma and Groton at 600 placements. Over our archive, `fg1`
 *   against the ground in the scale's box: 4.3–5.8:1 at the median, 3.2–5.0:1 against its
 *   brightest twentieth.
 *
 * If that proves too little to place marks by, the fallback is the photograph at full strength and
 * the lines edged.
 */
export const AERIAL_PAINT: Readonly<Record<string, number>> = {
  'raster-brightness-max': 0.85,
  'raster-saturation': 0,
};

/**
 * Where the photograph's layer goes: under the lowest winter pass in the style (a pass is the
 * newer, more specific picture), else at the console's raster band. Read from the layers' ids
 * alone (`getLayersOrder`), never `getStyle()`.
 */
export function consoleAerialAnchor(layerIds: readonly string[]): string | undefined {
  return layerIds.find((id) => id.startsWith(FREEZE_UP_LAYER_PREFIX)) ?? rasterAnchor(layerIds);
}

const anchorOn = (map: maplibregl.Map) => consoleAerialAnchor(map.getLayersOrder());

// ── Where the photograph stands ───────────────────────────────────────────────────────────────

/**
 * The summer aerial's state, as its credit says it (`summerAerial`'s state machine, read from
 * MapLibre's own events): `loading` until the dates and the first view are in; `loaded`; `partial`
 * and `failed` with *Try again*; `zoomIn` below the archive's floor; `none` where no cell of the view
 * is in the archive.
 */
export type AerialLoad = SummerAerialLoad;

/** The credit's dateless lead: the program alone. */
const PROGRAM = 'NAIP';

/** The words a state says after the dates (or after *NAIP* when there are none); none when in. */
export function aerialStateWords(load: AerialLoad): string | null {
  switch (load) {
    case 'failed':
      return AERIAL_LOAD_WORDS.failed;
    case 'partial':
      return AERIAL_LOAD_WORDS.partial;
    case 'zoomIn':
      return AERIAL_LOAD_WORDS.zoomIn;
    case 'none':
      return AERIAL_LOAD_WORDS.none;
    default:
      return null;
  }
}

/**
 * The credit as one line — what an embed's dock draws and what a reader hears: the dates (or
 * *NAIP* when there are none for this view), then what the state adds. *NAIP Aug 2023*; *NAIP Aug
 * 2023 · Part didn’t load*; *NAIP · Zoom in*; *NAIP · None in view*; *NAIP · Didn’t load*. A state
 * that has no dates for the view never carries any (`zoomIn`, `none`), and a photograph on screen
 * never loses its date to a state line (`partial`, and `failed` once the dates are in — MapLibre may
 * hold an older tile in a failed one's place). `null` dates while loading: *NAIP* (the spinner says
 * the rest).
 */
export function aerialCreditLine(credit: string | null, load: AerialLoad): string {
  const words = aerialStateWords(load);
  const dated = load === 'zoomIn' || load === 'none' ? null : credit;
  const lead = dated ?? PROGRAM;
  return words === null ? lead : `${lead} · ${words}`;
}

/** What the credit draws with its words: the state, and *Try again* where it can help. */
export interface AerialLoadView {
  load: AerialLoad;
  /** Asks again for what didn't come; offered only while `failed` or `partial`. */
  onRetry?: () => void;
  /** *Try again* was pressed and its answer isn't in yet. */
  pending?: boolean;
}

/** The summer aerial on a live map: its state, and its dates (`null` until the index is in). */
export interface SummerAerialView extends AerialLoadView {
  /** *NAIP Aug 2023* / *NAIP Jun 2021 – Aug 2023*; `null` while the dates aren't in, or none apply. */
  credit: string | null;
}

/**
 * The state with *Try again* where it can help — and, once pressed, held as *Trying again…* while
 * the credit says it is loading again, so the button the operator pressed doesn't vanish under
 * them; it goes when the answer is in.
 */
export function aerialLoadView(
  load: AerialLoad,
  onRetry: () => void,
  pending: boolean,
): AerialLoadView {
  if (load === 'failed' || load === 'partial') return { load, onRetry, pending };
  if (load === 'loading' && pending) return { load, onRetry, pending };
  return { load };
}

/**
 * A still's state (a story's, a test's): the one it was handed, and *Try again* that holds as
 * *Trying again…* — there is no archive behind a still to answer it.
 */
export function useStillAerialLoad(load: AerialLoad = 'loaded'): AerialLoadView {
  const [pending, setPending] = useState(false);
  return aerialLoadView(load, () => setPending(true), pending);
}

/**
 * A still's credit and state from the flights it says are under its view: *NAIP Aug 2023* (or the
 * range) and in, unless a state is handed; no range is *None in view*; loading has no dates yet (the
 * spinner).
 */
export function useStillAerial(
  range: NaipCreditRange | null,
  load?: AerialLoad,
): { credit: string | null; load: AerialLoadView } {
  const at = load ?? (range === null ? 'none' : 'loaded');
  const view = useStillAerialLoad(at);
  return {
    credit: range === null || at === 'loading' ? null : summerAerialCredit(range),
    load: view,
  };
}

// ── The layer ─────────────────────────────────────────────────────────────────────────────────

/** Whether a deploy fault (a refused index, a URL that names no archive) was reported this session. */
let reported = false;

/**
 * A refused index or a URL that names no archive goes to Sentry once a session — the archive and
 * its index don't belong together, which no retry fixes. A network failure is a blip: not reported.
 */
function reportDeployFault(error: unknown): void {
  if (reported || !isConfigured.sentry) return;
  reported = true;
  Sentry.captureException(error, { tags: { layer: 'summer-aerial' } });
}

/** Test support: report the next deploy fault again. */
export function forgetAerialReport(): void {
  reported = false;
}

/** The view a live map shows, as the credit and the tiles under it. */
function viewOf(map: maplibregl.Map, index: Parameters<typeof creditOf>[0]) {
  const b = map.getBounds();
  const bounds = {
    minLat: b.getSouth(),
    minLng: b.getWest(),
    maxLat: b.getNorth(),
    maxLng: b.getEast(),
  };
  const zoom = map.getZoom();
  return { credit: creditOf(index, bounds, zoom), under: tilesUnder(bounds, zoom) };
}

/** The `sourceId` and `tile` MapLibre's source events and errors carry. */
interface SourceEvent {
  sourceId?: string;
  tile?: { tileID: { canonical: { z: number; x: number; y: number } } };
}

/** Whether this source is on `map` and every tile it wants is in (or failed). */
const sourceSettled = (map: maplibregl.Map): boolean =>
  map.getSource(SUMMER_AERIAL_SOURCE) !== undefined && map.isSourceLoaded(SUMMER_AERIAL_SOURCE);

/**
 * **The summer aerial on a live console map**, while `on` and configured (`null` otherwise: no
 * layer, no credit). In order, on the live map only (the theme-switch lesson — a write to a map
 * whose style is gone throws):
 *
 * 1. The archive's date index (`loadNaipIndex`, once a session) and its header (`getHeader()` on the
 *    very `PMTiles` the shared protocol resolves the source through, so MapLibre's TileJSON read is
 *    a cache hit) are fetched in parallel. **Nothing is added until both are in** (D318); either
 *    failing is *Didn't load*.
 * 2. The source and its layer go in at `consoleAerialAnchor`, painted {@link AERIAL_PAINT}; the
 *    credit is the view's (`creditOf`), re-read on every `moveend`.
 * 3. The state follows MapLibre's own events for this source: `sourcedata` (a tile in; settled once
 *    `isSourceLoaded` — never `idle`, which may never come after a late source) and `error` (with a
 *    `tile`: that tile; without: the archive). An errored tile counts while it is under the view.
 *
 * A theme switch re-creates the map and the page's protocol: the hook starts again on the new map
 * (the index is cached; the header is read again through the new protocol's instance). *Try again*
 * replaces the archive's instance on the shared protocol — `pmtiles` keeps a failed header, and
 * MapLibre never asks for an errored tile again — fetches the index again if it had failed, and
 * removes and re-adds the source.
 */
export function useSummerAerial({
  liveMap,
  on,
  url = env.naipPmtilesUrl,
}: {
  liveMap: () => maplibregl.Map | null;
  on: boolean;
  /** The archive's URL; the deployment's unless a story or test says. */
  url?: string;
}): SummerAerialView | null {
  const active = on && summerAerialAvailable(url);
  const [state, dispatch] = useReducer(summerAerialStep, SUMMER_AERIAL_START);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  /** *Try again* was pressed: the next run replaces the archive's instance. */
  const retrying = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` is Try again's re-run.
  useEffect(() => {
    const map = liveMap();
    if (!map || !active) return;
    let alive = true;
    const send = (event: SummerAerialEvent) => {
      if (alive) dispatch(event);
    };
    send({ type: 'start' });
    const fresh = retrying.current;
    retrying.current = false;
    let index: Parameters<typeof creditOf>[0] | null = null;

    const onData = (event: maplibregl.MapSourceDataEvent) => {
      const e = event as SourceEvent;
      if (e.sourceId !== SUMMER_AERIAL_SOURCE) return;
      if (e.tile) send({ type: 'tileLoaded', tile: tileKey(e.tile.tileID.canonical) });
      if (sourceSettled(map)) send({ type: 'settled' });
    };
    const onError = (event: maplibregl.ErrorEvent) => {
      const e = event as maplibregl.ErrorEvent & SourceEvent;
      if (e.sourceId !== SUMMER_AERIAL_SOURCE) return;
      if (!e.tile) {
        send({ type: 'sourceError' });
        return;
      }
      send({ type: 'tileError', tile: tileKey(e.tile.tileID.canonical) });
      // A failed tile is the last word on it: no `sourcedata` follows the last one to fail.
      if (sourceSettled(map)) send({ type: 'settled' });
    };
    const onMove = () => {
      if (index !== null) send({ type: 'moved', ...viewOf(map, index) });
    };
    map.on('sourcedata', onData);
    map.on('error', onError);
    map.on('moveend', onMove);

    let archive: SummerAerialArchive | null = null;
    try {
      archive = summerAerialArchive(url);
    } catch {
      // A URL that names no archive: a deploy fault, shown as the layer failing. Reported in words
      // of its own, never core's, which quote the URL — and a URL's query may carry a token.
      reportDeployFault(new Error('VITE_NAIP_PMTILES_URL names no .pmtiles archive'));
    }
    const reader =
      archive === null
        ? null
        : fresh
          ? replacePmtilesArchive(archive.url)
          : pmtilesArchive(archive.url);
    if (archive === null || reader === null) {
      send({ type: 'refused' });
    } else {
      const known = archive;
      Promise.all([loadNaipIndex(known), reader.getHeader()]).then(
        ([loaded]) => {
          // A map taken down meanwhile (a theme switch, the switch off) is never written to.
          if (!alive || liveMap() !== map) return;
          index = loaded;
          addSummerAerial(map, known, { beforeId: anchorOn(map), paint: AERIAL_PAINT });
          send({ type: 'ready', ...viewOf(map, loaded) });
        },
        (error: unknown) => {
          if (error instanceof NaipIndexRefused) reportDeployFault(error);
          send({ type: 'refused' });
        },
      );
    }

    return () => {
      alive = false;
      // Forgotten at once, so the switch back on (or the next map) never shows this run's words.
      dispatch({ type: 'start' });
      map.off('sourcedata', onData);
      map.off('error', onError);
      map.off('moveend', onMove);
      // A map taken down with its style (a theme switch) has nothing to remove: the live one only.
      if (liveMap() === map) removeSummerAerial(map);
    };
  }, [liveMap, active, url, attempt]);

  // Try again is answered once the view settles again, or fails again — or forgotten when the layer
  // comes down (switched off), so the next switch on is an ordinary load, never *Trying again…*.
  // Keyed on the whole state, not its `load`: a retry refused at once (a URL that names no archive)
  // goes failed → loading → failed inside one batch, so `load` never changes, though every step
  // makes a new state.
  useEffect(() => {
    if (!active || state.load !== 'loading') setPending(false);
  }, [state, active]);

  const onRetry = useCallback(() => {
    retrying.current = true;
    setPending(true);
    setAttempt((n) => n + 1);
  }, []);

  if (!active) return null;
  const view = aerialLoadView(state.load, onRetry, pending);
  const credit = state.credit !== null && 'credit' in state.credit ? state.credit.credit : null;
  return { ...view, credit };
}
