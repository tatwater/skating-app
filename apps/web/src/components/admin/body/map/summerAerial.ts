/**
 * **The console's summer aerial, read from our own archive** (B05-2, D318) — the seams.
 *
 * Every console map that draws the summer aerial reads ONE 512-px raster PMTiles source,
 * `pmtiles://<VITE_NAIP_PMTILES_URL>`, through the page's shared protocol (`lib/mapCanvas`'s
 * `pmtilesArchive` / `replacePmtilesArchive`), dated by the archive's date index over the cells in
 * view. This file holds what that layer is built from, and nothing React: the configuration (blank
 * means no row and no layer), the archive's derived names, the source's spec, and the typed
 * contracts for the index reader, the credit over the view, the tiles under it, the source and
 * layer adder and the state machine the credit reads. The hook (`useSummerAerial`) lives with the
 * console's other aerial pieces in `consoleAerial.ts`.
 *
 * The pieces marked *not built yet* are signatures for the new layer's build to fill (the B05-2
 * swap); they throw until then, and nothing calls them while the USGS path still draws the
 * aerial. Where the code that lands needs a different shape, the code wins.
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
  type NaipCellIndex,
  type NaipCreditRange,
  naipArchiveName,
  naipIndexUrl,
} from '@skating/core';
import type * as maplibregl from 'maplibre-gl';
import { env } from '@/lib/env';

/** The source's id, and its one layer's. */
export const SUMMER_AERIAL_SOURCE = 'summer-aerial';
/** The layer's id: the source's, since the source has exactly one layer. */
export const SUMMER_AERIAL_LAYER = SUMMER_AERIAL_SOURCE;
/** What MapLibre's collapsed attribution names: the program, which is public domain (courtesy). */
export const SUMMER_AERIAL_ATTRIBUTION = 'USDA NAIP';
/** The archive's tile edge: MapLibre's zoom is then the archive's tile zoom, 7–17. */
export const SUMMER_AERIAL_TILE_SIZE = 512;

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

// ── The contracts the new layer fills ────────────────────────────────────────────────────────────

/** A seam's body that the swap hasn't built yet. */
function notBuilt(name: string): Error {
  return new Error(`${name}: not built yet — the summer aerial's new layer fills it (B05-2)`);
}

/** The separator core's `formatNaipCreditRange` writes between a range's two months. */
const RANGE_DASH = ' – ';

/**
 * The room a line keeps past its words before it counts as fitting, in px: Linux's Chromium rounds
 * glyph advances up where macOS doesn't, so a line that fits by less on one may not on the other.
 * With it the decision is the same on every machine.
 */
export const CREDIT_FIT_SLACK_PX = 16;

/**
 * **How a credit sits on its lines** — the one place the rule lives (F-13; the founder,
 * 2026-11-29: (a) "for now", then the date line left-aligned with the switch's left edge across
 * the row's whole inner width). A credit is **one line when it fits** the line's width with
 * {@link CREDIT_FIT_SLACK_PX} to spare; a range that doesn't wraps **at the dash**, the dash ending
 * the first line — *NAIP Jun 2021 –* over *Aug 2023*; anything else stays whole (never truncated,
 * never abbreviated). Decided from the width the caller measured, never from a fixed list, so a
 * wider rack (option (b)) or another font changes the answer here and nowhere else.
 *
 * Measured at the rack's 9rem (`SummerAerialCreditFit.stories`, macOS Chromium, Saira at the assist
 * size): 129 px from the switch's left edge to the row's inner edge; a single month 85–89.5 px,
 * every range 145.5–159 px (153.5 px at widest with the dash unspaced) — so a month is one line and
 * a range wraps, its two lines at most 98 and 58.5 px.
 *
 * @param available the line box's content width, px
 * @param measure a line's rendered width in px, in the line's own type (`measureTextIn`)
 */
export function summerAerialCreditLines(
  credit: string,
  available: number,
  measure: (text: string) => number,
): string[] {
  if (measure(credit) + CREDIT_FIT_SLACK_PX <= available) return [credit];
  const dash = credit.indexOf(RANGE_DASH);
  if (dash === -1) return [credit];
  return [credit.slice(0, dash + RANGE_DASH.length - 1), credit.slice(dash + RANGE_DASH.length)];
}

/**
 * A measure for {@link summerAerialCreditLines}: a line's width as `host`'s own type draws it —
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

/**
 * The view's credit, or why it has none: *NAIP Aug 2023* / *NAIP Jun 2021 – Aug 2023*; `zoomIn`
 * below the archive's floor (tile zoom 7, where nothing is drawn); `none` when no cell under the
 * view is in the index — never a dateless *NAIP*.
 */
export type SummerAerialCredit = { credit: string } | { load: 'zoomIn' | 'none' };

/**
 * The date index for the session (G-21): fetched when a console map first needs it, one promise per
 * URL shared by every map, **a failure not remembered** (a later map, or *Try again*, asks again);
 * parsed by core's `parseNaipCellIndex` against `archive.name`, so an index for another archive is
 * refused and fails the layer. *Not built yet.*
 */
export function loadNaipIndex(
  _archive: SummerAerialArchive,
  _fetcher: typeof fetch = fetch,
): Promise<NaipCellIndex> {
  return Promise.reject(notBuilt('loadNaipIndex'));
}

/** Test support: forget every index and every fetch in flight. *Not built yet.* */
export function forgetNaipIndex(): void {
  throw notBuilt('forgetNaipIndex');
}

/** The credit's words for a range: `NAIP ${formatNaipCreditRange(range)}`. *Not built yet.* */
export function summerAerialCredit(_range: NaipCreditRange): string {
  throw notBuilt('summerAerialCredit');
}

/**
 * The view's credit or state (§10.11 (2)): the cells are core's `quarterQuadsIn(bounds)` (a
 * superset of what is drawn, so the range only widens, never misdates), the range core's
 * `naipCreditRange` over the cells the index holds. `zoomIn` exactly below tile zoom 7; `none`
 * exactly when no cell under the bounds is indexed. *Not built yet.*
 */
export function creditOf(_index: NaipCellIndex, _bounds: BBox, _zoom: number): SummerAerialCredit {
  throw notBuilt('creditOf');
}

/**
 * The archive's tiles under the view, as `z/x/y` at MapLibre's zoom rounded and clamped to the
 * archive's 7–17 — computed from the bounds, never from MapLibre's internals — so an errored tile
 * that leaves the view stops counting and one that returns counts again. *Not built yet.*
 */
export function tilesUnder(_bounds: BBox, _zoom: number): Set<string> {
  throw notBuilt('tilesUnder');
}

/**
 * Add the source and its layer to a **live** map (the theme-switch rule: only `liveMap()`'s), at
 * `beforeId` (`consoleAerialAnchor`), painted `paint` (`AERIAL_PAINT`). Called only once the index
 * and the header have loaded. *Not built yet.*
 */
export function addSummerAerial(
  _map: maplibregl.Map,
  _archive: SummerAerialArchive,
  _layer: { beforeId: string | undefined; paint: Readonly<Record<string, number>> },
): void {
  throw notBuilt('addSummerAerial');
}

/** Remove the layer and the source if present (switched off, or *Try again* before re-adding). *Not built yet.* */
export function removeSummerAerial(_map: maplibregl.Map): void {
  throw notBuilt('removeSummerAerial');
}

// ── The states (G-22) ────────────────────────────────────────────────────────────────────────────

/**
 * What the credit says: *Loading…* from the switch on (or *Try again*) until the index, the header
 * and the first view's tiles are in, and not again on later pans; `loaded`; `partial` (*Part
 * didn't load*) when a tile under the view fired `error`; `failed` (*Didn't load*) when the header
 * or the index failed, or every tile under the view did; `zoomIn` (*Zoom in* — the founder's words, 2026-11-29) below the
 * archive's floor; `none` (*None in view*) when no cell under the view is indexed. No timeout:
 * the tiles are static.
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
  /** `error` for this source carrying a `tile`: that tile, as `z/x/y`. */
  | { type: 'tileError'; tile: string }
  /** `error` for this source with no `tile`: the archive itself failed. */
  | { type: 'sourceError' }
  /** `moveend`: the new view's credit and the tiles under it. */
  | { type: 'moved'; credit: SummerAerialCredit; under: ReadonlySet<string> };

/** The state machine's state. The build may widen it. */
export interface SummerAerialState {
  load: SummerAerialLoad;
  /** The view's credit or why there is none; `null` until the index is in. */
  credit: SummerAerialCredit | null;
  /** The tiles under the view (`tilesUnder`). */
  under: ReadonlySet<string>;
  /** Every tile that fired `error` since the last start; only those under the view count. */
  errored: ReadonlySet<string>;
}

/** Off, or just switched on: nothing known yet. */
export const SUMMER_AERIAL_START: SummerAerialState = {
  load: 'loading',
  credit: null,
  under: new Set(),
  errored: new Set(),
};

/** One event's effect on the state (pure, so the rules are tested without a map). *Not built yet.* */
export function summerAerialStep(
  _state: SummerAerialState,
  _event: SummerAerialEvent,
): SummerAerialState {
  throw notBuilt('summerAerialStep');
}
