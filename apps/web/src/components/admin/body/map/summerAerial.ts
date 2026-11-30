/**
 * **The console's summer aerial, read from our own archive** (B05-2, D318) — the seams.
 *
 * Every console map that draws the summer aerial reads ONE 512-px raster PMTiles source,
 * `pmtiles://<VITE_NAIP_PMTILES_URL>`, through the page's shared protocol (`lib/mapCanvas`'s
 * `pmtilesArchive` / `replacePmtilesArchive`), dated by the archive's date index over the cells in
 * view. This file holds what that layer is built from, and nothing React: the configuration (blank
 * means no row and no layer), the archive's derived names, the source's spec, the index reader, the
 * credit over the view and its lines, the tiles under it, the source and layer adder and the state
 * machine the credit reads. The hook (`useSummerAerial`) lives with the console's other aerial
 * pieces in `consoleAerial.ts`.
 *
 * The rules they carry (B05 §10.10–§10.12): the layer is added only once the index AND the archive's
 * header have loaded (D318: no frame without its date); a failed index or header is the layer
 * failing (*Didn't load*, *Try again*), never a photograph with no date; the states come from
 * MapLibre's own events for this source (`sourcedata` with `isSourceLoaded`, never `idle`; `error`
 * with or without a `tile`); *Try again* replaces the archive's instance on the shared protocol and
 * re-adds the source. Console staff only (D316): nothing under `components/skater/`, a `_skater`
 * route or the phone imports this.
 */

import type { RasterSourceSpecification } from '@maplibre/maplibre-gl-style-spec';
import {
  type BBox,
  formatNaipCreditRange,
  NAIP_MAX_ZOOM,
  NAIP_MIN_ZOOM,
  NAIP_TILE_SIZE,
  type NaipCellIndex,
  type NaipCreditRange,
  naipArchiveName,
  naipCreditRange,
  naipIndexUrl,
  naipTileZoom,
  parseNaipCellIndex,
  quarterQuadsIn,
} from '@skating/core';
import type * as maplibregl from 'maplibre-gl';
import { env } from '@/lib/env';

/** The source's id, and its one layer's. */
export const SUMMER_AERIAL_SOURCE = 'summer-aerial';
/** The layer's id: the source's, since the source has exactly one layer. */
export const SUMMER_AERIAL_LAYER = SUMMER_AERIAL_SOURCE;
/** What MapLibre's collapsed attribution names: the program, which is public domain (courtesy). */
export const SUMMER_AERIAL_ATTRIBUTION = 'USDA NAIP';
/**
 * The archive's tile edge (core's `NAIP_TILE_SIZE`, the one the pipeline cuts at): MapLibre's zoom
 * is then the archive's tile zoom, 7–17.
 */
export const SUMMER_AERIAL_TILE_SIZE = NAIP_TILE_SIZE;

// ── Configuration (G-20) ─────────────────────────────────────────────────────────────────────────

/**
 * Whether this deployment has a summer aerial at all: `VITE_NAIP_PMTILES_URL` set. **Blank means no
 * *Summer aerial* row and no layer** — not a disabled row, not a broken layer — the bathymetry rule:
 * a checkout, CI, Storybook or a deployment not yet pointed at an archive simply doesn't offer it.
 * The viewer's stored switch is left alone, so the row comes back on when the URL is set.
 */
export function summerAerialAvailable(url: string = env.naipPmtilesUrl): boolean {
  return url.trim() !== '';
}

/** Everything the layer reads, derived from the one configured URL. */
export interface SummerAerialArchive {
  /** The archive's public URL, as configured (trimmed): the shared protocol's key for it. */
  url: string;
  /** `pmtiles://<url>`: the source's URL. */
  source: string;
  /** The date index beside it (`….pmtiles` → `…-cells.json`), by core's one rule. */
  indexUrl: string;
  /** The archive's file name, which its index must carry (`parseNaipCellIndex`). */
  name: string;
}

/**
 * The archive's names, or `null` when no URL is configured (no row, no layer). **Throws** on a URL
 * that isn't an archive's (no `….pmtiles` file at its end): a deploy fault, which the layer shows
 * as failing (*Didn't load*) and reports — never a silently missing row, which would hide it.
 */
export function summerAerialArchive(url: string = env.naipPmtilesUrl): SummerAerialArchive | null {
  const archive = url.trim();
  if (archive === '') return null;
  return {
    url: archive,
    source: `pmtiles://${archive}`,
    indexUrl: naipIndexUrl(archive),
    name: naipArchiveName(archive),
  };
}

/**
 * The source (G-19): one 512-px raster through `pmtiles://`. Its zoom range and bounds are the
 * archive's header's — the protocol answers MapLibre's TileJSON request from the header, the same
 * read the layer awaited before adding it, so nothing is configured twice.
 */
export function summerAerialSource(archive: SummerAerialArchive): RasterSourceSpecification {
  return {
    type: 'raster',
    url: archive.source,
    tileSize: SUMMER_AERIAL_TILE_SIZE,
    attribution: SUMMER_AERIAL_ATTRIBUTION,
  };
}

// ── The credit's line (F-13) ───────────────────────────────────────────────────────────────────────

/** The separator core's `formatNaipCreditRange` writes between a range's two months. */
const RANGE_DASH = ' – ';

/**
 * A range's short-year form: *NAIP Jun 2021 – Aug 2023* → *NAIP Jun ’21 – Aug ’23* — both ends
 * together, a typographic apostrophe (U+2019) before each two-digit year so they read as years and
 * not days (the founder, 2026-11-29), the dash as it was. `null` for anything but a range: a single
 * month always stays whole.
 */
export function summerAerialShortYears(credit: string): string | null {
  if (!credit.includes(RANGE_DASH)) return null;
  const short = credit.replace(/\b(?:19|20)(\d{2})\b/g, '\u2019$1');
  return short === credit ? null : short;
}

/** How the rack's date line shows a credit (`summerAerialCreditLine`). */
export interface SummerAerialCreditShown {
  /** The words drawn: the credit itself, or a range's short-year form. */
  shown: string;
  /** Too wide even so: CSS cuts it with an ellipsis at its end. */
  cut: boolean;
}

/**
 * **How a credit sits on the rack's one line** — the one place the rule lives (F-13; the founder,
 * 2026-11-29: the date line left-aligned with the switch's left edge across the row's whole inner
 * width, *always one line*, "truncate the text with an ellipsis", and "Jun ’21 – Aug ’23 if it will
 * fit"). A ladder, decided from the width the caller measured:
 *
 * 1. the credit whole, if it fits;
 * 2. else, for a range, its short-year form ({@link summerAerialShortYears}) if that fits;
 * 3. else the short-year form (a month: the month) cut by CSS's ellipsis at its end.
 *
 * Whatever is drawn, the line's text for a reader and the live region is the whole credit, and
 * hover or focus lays the whole credit over the line — the century is never a guess. No slack: the
 * line is cut by the browser that draws it, so the decision is that browser's own measure (half a
 * pixel for the box's rounding). Never wrapped, never another abbreviation.
 *
 * Measured (`SummerAerialCreditFit.stories`, macOS Chromium, Saira at the assist size): see that
 * story for the line's width at the rack's width and the widths of every form.
 *
 * @param available the line box's content width, px
 * @param measure a line's rendered width in px, in the line's own type (`measureTextIn`)
 */
export function summerAerialCreditLine(
  credit: string,
  available: number,
  measure: (text: string) => number,
): SummerAerialCreditShown {
  const fits = (text: string) => measure(text) <= available + 0.5;
  if (fits(credit)) return { shown: credit, cut: false };
  const short = summerAerialShortYears(credit);
  if (short === null) return { shown: credit, cut: true };
  return { shown: short, cut: !fits(short) };
}

/**
 * A measure for {@link summerAerialCreditLine}: a line's width as `host`'s own type draws it —
 * its font, size, tracking and case — read from an unseen, unwrapped copy of `host` laid beside it
 * and removed at once. Where nothing lays out (jsdom), every width is 0.
 */
export function measureTextIn(host: HTMLElement): (text: string) => number {
  return (text) => {
    const probe = host.cloneNode(false) as HTMLElement;
    probe.removeAttribute('id');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText +=
      ';position:absolute;visibility:hidden;white-space:nowrap;width:max-content;max-width:none';
    probe.textContent = text;
    (host.parentElement ?? host).append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  };
}

// ── The date index (G-21) ────────────────────────────────────────────────────────────────────────

/**
 * The index was read but refused: another archive's (it names a different file), a wrong version,
 * malformed JSON or entries. A deploy fault — the archive and its index don't belong together — so
 * the layer reports it once a session; a network failure is a blip and isn't reported.
 */
export class NaipIndexRefused extends Error {
  override name = 'NaipIndexRefused';
  /** Why, in its own words: core's refusal, or the parser's. */
  constructor(cause: unknown) {
    super("the summer aerial's date index was refused", { cause });
  }
}

/** One promise per index URL for the session; a failed one is dropped as it fails. */
const indexes = new Map<string, Promise<NaipCellIndex>>();

/**
 * The date index for the session (G-21): fetched when a console map first needs it, one promise per
 * URL shared by every map, **a failure not remembered** (a later map, or *Try again*, asks again);
 * parsed by core's `parseNaipCellIndex` against `archive.name`, so an index for another archive is
 * refused ({@link NaipIndexRefused}) and fails the layer. The index is published gzip-encoded, which
 * the browser undoes before `json()`.
 */
export function loadNaipIndex(
  archive: SummerAerialArchive,
  fetcher: typeof fetch = fetch,
): Promise<NaipCellIndex> {
  const known = indexes.get(archive.indexUrl);
  if (known !== undefined) return known;
  const asked = fetcher(archive.indexUrl, { mode: 'cors' })
    .then(async (r) => {
      if (!r.ok) throw new Error(`the summer aerial's date index answered ${r.status}`);
      let json: unknown;
      try {
        json = await r.json();
      } catch (e) {
        // A body that arrived but isn't JSON is the file's fault; a dropped read is the network's.
        if (e instanceof SyntaxError) throw new NaipIndexRefused(e);
        throw e;
      }
      try {
        return parseNaipCellIndex(json, archive.name);
      } catch (e) {
        throw new NaipIndexRefused(e);
      }
    })
    .catch((e: unknown) => {
      // Not remembered: the next map (or Try again) asks again.
      indexes.delete(archive.indexUrl);
      throw e;
    });
  indexes.set(archive.indexUrl, asked);
  return asked;
}

/** Test support: forget every index and every fetch in flight. */
export function forgetNaipIndex(): void {
  indexes.clear();
}

// ── The credit over the view (§4.2, D318) ────────────────────────────────────────────────────────

/**
 * The archive's shallowest tile zoom (7): below it nothing is drawn (the overviews stop there).
 * Derived from the pipeline's own `NAIP_MIN_ZOOM`, so the credit's floor can't drift from the
 * archive's header.
 */
export const SUMMER_AERIAL_MIN_ZOOM = naipTileZoom(NAIP_MIN_ZOOM);
/**
 * The archive's deepest tile zoom (17): a closer camera overzooms these tiles. Derived from the
 * pipeline's `NAIP_MAX_ZOOM`, so an errored tile's canonical id and `tilesUnder` name one zoom.
 */
export const SUMMER_AERIAL_MAX_ZOOM = naipTileZoom(NAIP_MAX_ZOOM);

/**
 * The tile zoom MapLibre draws a 512-px raster at for a camera zoom: the zoom **rounded** (a raster
 * source's `roundZoom`; MapLibre's zoom is already in 512-px terms, so no scale step).
 */
export function summerAerialTileZoom(zoom: number): number {
  return Math.round(zoom);
}

/** The credit's words for a range: *NAIP Aug 2023*, or *NAIP Jun 2021 – Aug 2023*. */
export function summerAerialCredit(range: NaipCreditRange): string {
  return `NAIP ${formatNaipCreditRange(range)}`;
}

/**
 * The view's credit, or why it has none: *NAIP Aug 2023* / *NAIP Jun 2021 – Aug 2023*; `zoomIn`
 * below the archive's floor (tile zoom 7, where nothing is drawn); `none` when no cell under the
 * view is in the index — never a dateless *NAIP*.
 */
export type SummerAerialCredit = { credit: string } | { load: 'zoomIn' | 'none' };

/**
 * The view's credit or state (§10.11 (2)): the cells are core's `quarterQuadsIn(bounds)` (a
 * superset of what is drawn — a cell half off screen, a cell whose strip under the view is empty —
 * so the range only widens, never misdates), the range core's `naipCreditRange` over the cells the
 * index holds. `zoomIn` exactly when MapLibre's tile zoom ({@link summerAerialTileZoom}) is under
 * the archive's 7, where it draws nothing; `none` exactly when no cell under the bounds is indexed.
 * The dates are days and core formats them as written — no clock and no zone is involved, so a
 * flight's month is the same for every viewer.
 */
export function creditOf(index: NaipCellIndex, bounds: BBox, zoom: number): SummerAerialCredit {
  if (summerAerialTileZoom(zoom) < SUMMER_AERIAL_MIN_ZOOM) return { load: 'zoomIn' };
  const range = naipCreditRange(index, quarterQuadsIn(bounds));
  return range === null ? { load: 'none' } : { credit: summerAerialCredit(range) };
}

/** Web Mercator's limit: MapLibre's world stops here. */
const MAX_LAT = 85.051129;

/** A longitude's tile column at `z` (0–2^z−1; the east edge belongs to the last column). */
function tileX(lng: number, z: number): number {
  const n = 2 ** z;
  return Math.min(n - 1, Math.max(0, Math.floor(((lng + 180) / 360) * n)));
}

/** A latitude's tile row at `z` (0 at the north). */
function tileY(lat: number, z: number): number {
  const n = 2 ** z;
  const phi = (Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * n;
  return Math.min(n - 1, Math.max(0, Math.floor(y)));
}

/** A tile's key as {@link tilesUnder} writes it and MapLibre's `tile.tileID.canonical` reads. */
export function tileKey({ z, x, y }: { z: number; x: number; y: number }): string {
  return `${z}/${x}/${y}`;
}

/**
 * The archive's tiles under the view, as `z/x/y` at MapLibre's tile zoom clamped to the archive's
 * 7–17 (an overzoomed camera reads its tile 17s; an errored tile's canonical id is one of them) —
 * computed from the bounds, never from MapLibre's internals — so an errored tile that leaves the view
 * stops counting and one that returns counts again. Every point in the bounds lies in one of them.
 */
export function tilesUnder(bounds: BBox, zoom: number): Set<string> {
  const z = Math.min(
    SUMMER_AERIAL_MAX_ZOOM,
    Math.max(SUMMER_AERIAL_MIN_ZOOM, summerAerialTileZoom(zoom)),
  );
  const x0 = tileX(bounds.minLng, z);
  const x1 = tileX(bounds.maxLng, z);
  const y0 = tileY(bounds.maxLat, z);
  const y1 = tileY(bounds.minLat, z);
  const tiles = new Set<string>();
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) tiles.add(tileKey({ z, x, y }));
  }
  return tiles;
}

// ── The source and its layer ─────────────────────────────────────────────────────────────────────

/**
 * Add the source and its layer to a **live** map (the theme-switch rule: only `liveMap()`'s), at
 * `beforeId` (`consoleAerialAnchor`), painted `paint` (`AERIAL_PAINT`). Called only once the index
 * and the header have loaded (D318). A source or layer already there is left as it is.
 */
export function addSummerAerial(
  map: maplibregl.Map,
  archive: SummerAerialArchive,
  layer: { beforeId: string | undefined; paint: Readonly<Record<string, number>> },
): void {
  if (!map.getSource(SUMMER_AERIAL_SOURCE)) {
    map.addSource(SUMMER_AERIAL_SOURCE, summerAerialSource(archive));
  }
  if (!map.getLayer(SUMMER_AERIAL_LAYER)) {
    map.addLayer(
      {
        id: SUMMER_AERIAL_LAYER,
        type: 'raster',
        source: SUMMER_AERIAL_SOURCE,
        paint: { ...layer.paint },
      },
      layer.beforeId,
    );
  }
}

/** Remove the layer and the source if present (switched off, or *Try again* before re-adding). */
export function removeSummerAerial(map: maplibregl.Map): void {
  if (map.getLayer(SUMMER_AERIAL_LAYER)) map.removeLayer(SUMMER_AERIAL_LAYER);
  if (map.getSource(SUMMER_AERIAL_SOURCE)) map.removeSource(SUMMER_AERIAL_SOURCE);
}

// ── The states (G-22) ────────────────────────────────────────────────────────────────────────────

/**
 * What the credit says: `loading` from the switch on (or *Try again*) until the index, the header
 * and the first view's tiles are in, and not again on later pans; `loaded`; `partial` (*Part didn't
 * load*) when a tile under the view fired `error` and another under it arrived; `failed` (*Didn't
 * load*) when the header or the index failed, or a tile under the view failed and none under it
 * arrived; `zoomIn` (*Zoom in* — the founder's words, 2026-11-29) below the archive's floor; `none`
 * (*None in view*) when no cell under the view is indexed. No timeout: the tiles are static.
 */
export type SummerAerialLoad = 'loading' | 'loaded' | 'partial' | 'failed' | 'zoomIn' | 'none';

/** What the layer hears, each from one source of truth. */
export type SummerAerialEvent =
  /** Switched on, or *Try again* pressed: *Loading…* until the first view settles. */
  | { type: 'start' }
  /** The index and the header loaded and the source is on the live map; the view as it stands. */
  | { type: 'ready'; credit: SummerAerialCredit; under: ReadonlySet<string> }
  /** The index or the header failed (or the index named another archive): *Didn't load*. */
  | { type: 'refused' }
  /** `sourcedata` for this source with `isSourceLoaded(SUMMER_AERIAL_SOURCE)` — never `idle`. */
  | { type: 'settled' }
  /** `sourcedata` for this source carrying a `tile`: that tile came (an empty one too), as `z/x/y`. */
  | { type: 'tileLoaded'; tile: string }
  /** `error` for this source carrying a `tile`: that tile, as `z/x/y`. */
  | { type: 'tileError'; tile: string }
  /** `error` for this source with no `tile`: the archive itself failed. */
  | { type: 'sourceError' }
  /** `moveend`: the new view's credit and the tiles under it. */
  | { type: 'moved'; credit: SummerAerialCredit; under: ReadonlySet<string> };

/** The state machine's state. */
export interface SummerAerialState {
  load: SummerAerialLoad;
  /** The view's credit or why there is none; `null` until the index is in. */
  credit: SummerAerialCredit | null;
  /** The tiles under the view (`tilesUnder`). */
  under: ReadonlySet<string>;
  /** Every tile that fired `error` since the last start; only those under the view count. */
  errored: ReadonlySet<string>;
  /** Every tile that came since the last start; only those under the view count. */
  arrived: ReadonlySet<string>;
  /** The first view after the start has settled: later pans never say *Loading…* again. */
  settled: boolean;
  /** The index, the header or the source failed: nothing of the layer draws until *Try again*. */
  refused: boolean;
}

/** Off, or just switched on: nothing known yet. */
export const SUMMER_AERIAL_START: SummerAerialState = {
  load: 'loading',
  credit: null,
  under: new Set(),
  errored: new Set(),
  arrived: new Set(),
  settled: false,
  refused: false,
};

const hasAny = (tiles: ReadonlySet<string>, under: ReadonlySet<string>): boolean => {
  for (const tile of under) if (tiles.has(tile)) return true;
  return false;
};

/** The load a state says, from its facts alone. */
function loadOf(s: Omit<SummerAerialState, 'load'>): SummerAerialLoad {
  if (s.refused) return 'failed';
  if (s.credit === null) return 'loading';
  if ('load' in s.credit) return s.credit.load;
  if (!s.settled) return 'loading';
  if (!hasAny(s.errored, s.under)) return 'loaded';
  return hasAny(s.arrived, s.under) ? 'partial' : 'failed';
}

const plus = (tiles: ReadonlySet<string>, tile: string) => new Set(tiles).add(tile);
const minus = (tiles: ReadonlySet<string>, tile: string) => {
  const next = new Set(tiles);
  next.delete(tile);
  return next;
};

/** One event's effect on the state (pure, so the rules are tested without a map). */
export function summerAerialStep(
  state: SummerAerialState,
  event: SummerAerialEvent,
): SummerAerialState {
  const facts = ((): Omit<SummerAerialState, 'load'> => {
    switch (event.type) {
      case 'start':
        return SUMMER_AERIAL_START;
      case 'ready':
      case 'moved':
        return { ...state, credit: event.credit, under: event.under };
      case 'refused':
      case 'sourceError':
        return { ...state, refused: true };
      case 'settled':
        // Only a view the layer is drawing can settle.
        return state.credit === null ? state : { ...state, settled: true };
      case 'tileLoaded':
        return {
          ...state,
          arrived: plus(state.arrived, event.tile),
          errored: minus(state.errored, event.tile),
        };
      case 'tileError':
        return {
          ...state,
          errored: plus(state.errored, event.tile),
          arrived: minus(state.arrived, event.tile),
        };
    }
  })();
  return { ...facts, load: loadOf(facts) };
}
