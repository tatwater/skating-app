/**
 * Pure helpers for the water-body map (Phase 01 read-only; Phase 02a §4 adds tap-to-detail +
 * geolocation framing). Kept out of the imperative MapLibre component (`../components/MapView`)
 * so the data transforms, feature-state lookup, basemap style, and framing math are unit-testable
 * without a DOM/WebGL context.
 *
 * Basemap is Protomaps (D6) over hosted demo `.pmtiles` first, swapped to a self-built regional
 * extract later (Vermont in Phase 01, the Northeast in Phase 02b) — the tile URL is injected so that
 * swap is a config change.
 */

import { convertFilter } from '@maplibre/maplibre-gl-style-spec';
import { layers, type namedFlavor } from '@protomaps/basemaps';
import {
  type BBox,
  composeBasemapLayers,
  isActiveRow,
  type MapOutline,
  type MapRow,
  type OutlineLod,
  type OutlineLookup,
  type PartialStandingInput,
  REGION_BOUNDS_CORNERS,
} from '@skating/core';
import { themes } from '@skating/design';
import type { StyleSpecification } from 'maplibre-gl';
import { REGION_FILTER_JSON, REGION_MASK_JSON } from '../assets/regionMask';
import { mapEarth, mapUnknownWater, winterFlavor } from './winterFlavor';

/**
 * ODbL attribution for both the Protomaps basemap and our OSM-derived water data — a launch
 * gate (`04-integrations.md`), shown by the always-on `AttributionControl`. Treated like
 * "Powered by Strava": non-negotiable wherever the data appears.
 */
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';

/**
 * A Protomaps hosted **build** `.pmtiles` (whole-planet, for prototyping) + its static sprite
 * assets. Phase 01 renders against these to confirm the data; PR#5 swaps `DEMO_PMTILES_URL` for a
 * self-built extract (set `VITE_PMTILES_URL`) — Vermont in Phase 01, the Northeast region in Phase
 * 2.5. The sprites stay hosted by Protomaps; the fonts are ours ({@link GLYPHS_URL}).
 *
 * NB: Protomaps prunes dated builds, so this URL rotates and will eventually 404 (the old
 * `demo-bucket.protomaps.com/v4.pmtiles` went 404). Bump the date if it does — the live builds are
 * listed at maps.protomaps.com/builds. Production uses `VITE_PMTILES_URL`, not this default.
 */
export const DEMO_PMTILES_URL = 'https://build.protomaps.com/20251215.pmtiles';

/**
 * **The map's lettering, from our own storage**: the glyph files every text label is drawn with, in
 * the `skating-basemap` bucket behind `tiles.gliapp.co` (`docs/deployment-and-release.md`, step 5.4).
 * They were loaded from Protomaps' GitHub Pages before. The folder is named for the day they were
 * uploaded, 2026-12-20 (US Eastern).
 *
 * The files are `protomaps/basemaps-assets`' `fonts/` folder at commit `028c18f`, copied unchanged
 * under a dated folder with the font license (`OFL.txt`) beside them; a new copy goes under a new
 * date, never over this one, so a cached file is never a stale one. `{fontstack}` is the one name a
 * layer's `text-font` gives, so every name the map's layers use must be one of
 * {@link GLYPH_FONT_STACKS} (a test walks the styles for it).
 *
 * One address for every deployment, not one per deployment like the archives: the files are the
 * same everywhere, and the bucket's allowed origins (the same list for both of its addresses)
 * already name production, dev and `localhost:3000`. The website's content policy names its origin
 * ({@link GLYPHS_ORIGIN}, held to this by a test in `securityHeaders.test.ts`).
 */
export const GLYPHS_URL = 'https://tiles.gliapp.co/fonts/20261220/{fontstack}/{range}.pbf';

/** The font stacks uploaded beside {@link GLYPHS_URL}: Protomaps' four, 256 range files each. */
export const GLYPH_FONT_STACKS = [
  'Noto Sans Regular',
  'Noto Sans Medium',
  'Noto Sans Italic',
  // Only for a label in Devanagari script with no English name (`@protomaps/basemaps`).
  'Noto Sans Devanagari Regular v1',
] as const;

const SPRITE_BASE = 'https://protomaps.github.io/basemaps-assets/sprites/v4';

/**
 * Protomaps basemap flavor per app theme (D6/D34): `white` is the crisp, snowy light basemap — the
 * "wintery-but-functional" look — and `dark` is the evening map. Mapped from the theme provider's
 * resolved theme in `MapView`. (Other Protomaps flavors: `light`, `grayscale`, `black`.)
 */
export const MAP_FLAVORS = { light: 'white', dark: 'dark' } as const;
export type MapFlavor = (typeof MAP_FLAVORS)[keyof typeof MAP_FLAVORS];

export { mapEarth, mapListedWater, mapUnknownWater } from './winterFlavor';

/**
 * Icy water fill/outline per theme, layered over the basemap. Pale ice-blue on the white basemap;
 * a deeper glacial blue on the dark one. `AttributionControl` still surfaces the ODbL credit.
 */
export const WATER_PALETTE = {
  white: { fill: '#8fbfe0', outline: '#2f6690' },
  dark: { fill: '#3a6ea5', outline: '#9ecae1' },
} as const;

/**
 * The ring drawn around a point marker to lift it off whatever it lands on (D34 amendment).
 *
 * The twin of mobile's `PIN_HALO_COLOR`, and for the same reason: this was a flat `#ffffff` at every
 * call site, which is only half a halo. A white ring works by *contrast with the map*, so on the
 * dark basemap it stops being a separator and becomes a second bright thing competing with the pin
 * it surrounds. Keyed to the flavor's own surface, the ring is always the tone the map is nearest
 * to, and reads as a gap around the pin in both themes.
 *
 * The pin *fills* stay flavor-invariant on purpose: they're identity (green = a launch, amber = a
 * photo, violet = a bounty), and a color that means something must not change meaning with the
 * theme (D82).
 */
export const PIN_HALO_COLOR: Record<MapFlavor, string> = {
  white: themes.light.surface,
  dark: themes.dark.surface,
};

/**
 * The recorded-GPS-track line (Phase 08). Deliberately a warm accent, not part of the water ramp and
 * not part of the hazard danger ramp: a skated path is neither water nor a warning, and it must stay
 * legible against both the ice fill and a hazard footprint drawn over it.
 */
export const TRACK_PALETTE = {
  white: '#b4531f',
  dark: '#f0a06a',
} as const;

/** Initial framing — Burlington sits near the center of the region; the fallback when no device
 *  fix is available (device geolocation reframes on open when in-region, D12/D20). */
export const INITIAL_CENTER: [number, number] = [-73.15, 44.46];
export const INITIAL_ZOOM = 6.5;
/**
 * The region's extent, re-exported from `@skating/core` so the two apps cannot hold different
 * numbers. **No longer a pan fence** — with a whole-planet overview under the map there is a world
 * to look at, and `ReturnToRegion` brings a wandering user back rather than a wall stopping them
 * leaving. It is still what decides whether a device fix is somewhere we know anything about.
 */
export const NORTHEAST_REGION_BOUNDS = REGION_BOUNDS_CORNERS;

/** The mask geometry, parsed once per session rather than per style rebuild (theme toggles). */
const REGION_MASK = JSON.parse(REGION_MASK_JSON) as GeoJSON.FeatureCollection;

/**
 * The outline the basemap's own labels are filtered against, so a name belonging to one of our
 * five states draws *over* the mask rather than under it. See `REGION_LABEL_FILTER_NOTE`.
 */
const REGION_FILTER = JSON.parse(REGION_FILTER_JSON) as GeoJSON.Polygon | GeoJSON.MultiPolygon;

/** Source ids. `protomaps` is the regional archive and keeps its original name; `world` is new. */
export const REGION_SOURCE = 'protomaps';
export const WORLD_SOURCE = 'world';
export const MASK_SOURCE = 'region-mask';

/**
 * A thousandth short of opaque, which is what puts the mask in the same render pass as the labels it
 * has to cover. See `maskLayers`. Shared with mobile — if it ever goes back to 1, the map silently
 * starts showing Québec again.
 */
const MASK_FILL_OPACITY = 0.999;

/**
 * The flat fills that make everywhere-but-here look like nowhere.
 *
 * Three layers, drawn in this order: **sea**, then **land** on top of it, then the major **lakes**.
 * Together they tile the whole neighborhood, which matters more than it sounds — see below.
 *
 * Colored from what the basemap is actually painted in — `mapEarth` for land (the token the flavor's
 * own `earth` is overridden with, see `buildMapStyle`), the flavor's `water` for sea and lakes — so
 * the mask is not a gray rectangle laid over a map but the same land and the same pale gray the
 * basemap already paints with. The seam where it meets the world overview's own earth is invisible by
 * construction; the only seam a user can see is where it meets *our* detail, which is the border,
 * which is the point.
 *
 * **`fill-opacity: 0.999`, and it is not a rounding artifact.** MapLibre sends a fill to the *opaque*
 * render pass only at exactly opacity 1; everything else goes to the *translucent* pass. Symbols only
 * ever render in the translucent pass, and it runs after the opaque one with depth testing off — so an
 * opaque mask, however late in the layer order, was drawn *before* the labels beneath it and every
 * town in Québec and Connecticut rendered straight through it. A thousandth of transparency moves the
 * mask into the same pass as the labels, where being later in the list finally means being on top.
 */
function maskLayers(flavor: MapFlavor): StyleSpecification['layers'] {
  const water = mapUnknownWater(flavor);
  const earth = mapEarth(flavor);
  const fill = (id: string, kind: string, color: string) => ({
    id,
    type: 'fill' as const,
    source: MASK_SOURCE,
    filter: ['==', ['get', 'kind'], kind],
    paint: { 'fill-color': color, 'fill-opacity': MASK_FILL_OPACITY },
  });
  return [
    fill('region-mask-sea', 'sea', water),
    fill('region-mask-land', 'land', earth),
    fill('region-mask-water', 'water', water),
  ] as StyleSpecification['layers'];
}

/**
 * A MapLibre style: **two** Protomaps vector archives plus the region mask, themed by `flavor`
 * (D6/D34 — see `MAP_FLAVORS`), under our water layers (added imperatively in the component).
 *
 * `regionUrl` is the archive clipped to the five states — detail, from z6 up. `worldUrl` is a
 * whole-planet z0–6 overview that gives the map its oceans, its landmasses and its country lines at
 * every zoom, everywhere; without it the map ends in a straight line wherever the regional archive's
 * bbox ended, which is the bug this pair of sources exists to fix. It is optional, and a build with
 * no world archive configured degrades to what the map did before rather than to a blank screen.
 *
 * `composeBasemapLayers` owns the ordering and the zoom policy — see `@skating/core/basemapLayers`.
 * `attribution` on the sources is what the `AttributionControl` surfaces. The sprite matches the
 * flavor's light/dark icon set.
 */
export function buildMapStyle(input: {
  regionUrl: string;
  worldUrl?: string;
  flavor?: MapFlavor;
}): StyleSpecification {
  const { regionUrl, worldUrl, flavor = 'white' } = input;
  // The flavor, with its land swapped for ours: every basemap layer the generator paints with
  // `earth` (the earth fill itself, the landuse plates) then follows the token.
  //
  // **`background` as well as `earth`, and it is not a belt-and-braces override.** The generator
  // keys its `background` layer on a *separate* flavor field, which `white` sets to `#ffffff` —
  // the skater light field exactly, which is the whole thing this token exists to part the map
  // from. A background layer ignores its source and paints the entire viewport, so that field
  // color is what the pane shows for every frame before the earth tiles land and anywhere they
  // don't cover: override only `earth` and the edgeless pane comes back on every pan.
  const themed = winterFlavor(flavor) as unknown as ReturnType<typeof namedFlavor>;
  const region = layers(REGION_SOURCE, themed, { lang: 'en' });
  // With no world archive there is nothing to compose against, so the regional set is used whole —
  // including its own background and boundaries, which the two-source path deliberately drops.
  const world = worldUrl ? layers(WORLD_SOURCE, themed, { lang: 'en' }) : [];

  return {
    version: 8,
    glyphs: GLYPHS_URL,
    sprite: `${SPRITE_BASE}/${flavor === 'dark' ? 'dark' : 'light'}`,
    sources: {
      [REGION_SOURCE]: {
        type: 'vector',
        url: `pmtiles://${regionUrl}`,
        attribution: OSM_ATTRIBUTION,
      },
      ...(worldUrl
        ? {
            [WORLD_SOURCE]: {
              type: 'vector' as const,
              url: `pmtiles://${worldUrl}`,
              attribution: OSM_ATTRIBUTION,
            },
          }
        : {}),
      [MASK_SOURCE]: { type: 'geojson' as const, data: REGION_MASK },
    },
    // The cast bridges @protomaps/basemaps' LayerSpecification to maplibre-gl's identical type.
    layers: (worldUrl
      ? composeBasemapLayers({
          world,
          region,
          mask: maskLayers(flavor) as never[],
          regionFilter: {
            outline: REGION_FILTER,
            // The spec types `convertFilter` against its own `FilterSpecification`; core keeps the
            // signature loose so it need not depend on the style spec at all.
            convertFilter: convertFilter as (filter: unknown) => unknown,
          },
        })
      : [...region, ...(maskLayers(flavor) as never[])]) as StyleSpecification['layers'],
  };
}

/**
 * A whole stored body, for a map drawn from bodies rather than map rows — the admin lake editor's.
 * The skater map draws from map rows and outlines (`mapRowsToFeatureCollection`). `polygon` is the
 * stored GeoJSON geometry — typed as the full `Geometry` union (what the schema's `geoJson`
 * validator allows); water bodies are Polygon/MultiPolygon in practice and MapLibre renders any.
 */
export interface MappableBody {
  _id: string;
  name: string;
  type: string;
  polygon: GeoJSON.Geometry;
  /**
   * The standing fields (A07b): `removedAt`, `publicAccess`, `dormant`, `reviewStatus`, `dedupStatus`.
   * Any body that is not `active` draws dimmed — `isActiveRow` reads them all, so the map cannot
   * show a dormant lake at full opacity by forgetting a case.
   */
  removedAt?: number;
  removalReason?: PartialStandingInput['removalReason'];
  publicAccess?: PartialStandingInput['publicAccess'];
  dormant?: PartialStandingInput['dormant'];
  reviewStatus?: PartialStandingInput['reviewStatus'];
  dedupStatus?: PartialStandingInput['dedupStatus'];
}

/**
 * Water bodies → a GeoJSON `FeatureCollection` for a `water` source. Each feature gets a **numeric
 * `id`** (its array index), what MapLibre feature-state keys on. The string `_id`/name/type ride
 * along as feature properties (a tap reads `_id` to navigate).
 *
 * `selfFlaggedIds` are the bodies **this viewer** has reported as having no public access (A06f).
 * They draw dimmed for that person alone — an unconfirmed report must not change anyone else's map,
 * or one account could dim any lake in the corpus. It rides the properties bag rather than
 * feature-state (which is how favorites do it) so that the mobile client, whose binding has no
 * ergonomic `setFeatureState`, can share one expression instead of growing a parallel filtered layer.
 */
export function waterBodiesToFeatureCollection(
  bodies: readonly MappableBody[],
  selfFlaggedIds: ReadonlySet<string> = new Set(),
  /** Bodies the active weather filter did not match (A06h / D166) — drawn dimmed, never hidden. */
  weatherDimmedIds: ReadonlySet<string> = new Set(),
): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: bodies.map((body, index) => ({
      type: 'Feature',
      id: index,
      geometry: body.polygon,
      properties: {
        _id: body._id,
        name: body.name,
        type: body.type,
        inactive: !isActiveRow(body),
        selfFlagged: selfFlaggedIds.has(body._id),
        weatherDimmed: weatherDimmedIds.has(body._id),
      },
    })),
  };
}

/**
 * The outline a row draws with: its outline at `lod` when the device holds it, else at the other
 * level, else `undefined`. The other level is the same body at a different detail, never another
 * shape, so a body never blinks out while its finer outline loads, nor while a coarser one does on
 * the way back out — it draws at the detail it has. Keyed by the row's stamp: an outline of an older
 * stamp is never asked for, so an edited shoreline never draws as the old one.
 */
export function heldOutline(
  row: Pick<MapRow, 'id' | 'stamp'>,
  outlineOf: OutlineLookup,
  lod: OutlineLod,
): MapOutline | undefined {
  return (
    outlineOf(row.id, row.stamp, lod) ??
    outlineOf(row.id, row.stamp, lod === 'full' ? 'coarse' : 'full')
  );
}

/**
 * **The skater map's `water` source** (B01-3x): map rows and the outlines the device holds → one
 * feature per row with an outline at either level (`heldOutline`). A row with neither draws no
 * shape yet — never a stand-in shape (a box, a dot) that the outline would then replace — and
 * arrives the moment its outline does: the data layer hands a new lookup when one lands.
 *
 * The properties are the ones `waterBodiesToFeatureCollection` gave, value for value, so every layer
 * filter and expression in `mapLayers` reads them unchanged: `inactive` is a row's `standing` not
 * being `active` (the server cut it by `standingOf`, the rule `isActiveRow` reads), so a dormant or
 * removed lake still draws dimmed — it is never promoted to full strength by a missing field.
 */
export function mapRowsToFeatureCollection(
  rows: readonly MapRow[],
  outlineOf: OutlineLookup,
  lod: OutlineLod,
  selfFlaggedIds: ReadonlySet<string>,
  weatherDimmedIds: ReadonlySet<string>,
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const row of rows) {
    const geometry = heldOutline(row, outlineOf, lod);
    if (geometry === undefined) continue;
    features.push({
      type: 'Feature',
      id: features.length,
      geometry,
      properties: {
        _id: row.id,
        name: row.name,
        type: row.type,
        inactive: row.standing !== 'active',
        selfFlagged: selfFlaggedIds.has(row.id),
        weatherDimmed: weatherDimmedIds.has(row.id),
      },
    });
  }
  return { type: 'FeatureCollection', features };
}

/**
 * Named sub-area outlines + labels (A02 / D60), a **second** source over the water layer.
 *
 * Deliberately not folded into the water source: a bay is drawn inside its parent, so the two
 * collections overlap by construction, and MapLibre resolves a tap by layer order. Keeping them
 * apart is what lets a tap on Malletts Bay still open Lake Champlain — the bay is a name on a lake,
 * not a thing you can select — while the label draws on top of the fill it sits in.
 */
export const SUB_AREA_PALETTE = {
  white: { outline: '#2f6690', label: '#1f4b6b', halo: '#ffffff' },
  dark: { outline: '#9ecae1', label: '#cfe6f5', halo: '#0b1622' },
} as const;

/** The minimal sub-area shape the map consumes from `subAreas.listInViewport`. */
export interface MappableSubArea {
  _id: string;
  waterBodyId: string;
  name: string;
  polygon: GeoJSON.Geometry;
  centroid: { lat: number; lng: number };
}

/**
 * Sub-areas → the `sub-areas` source: one **polygon** feature per bay for the dashed outline, plus
 * one **point** feature at its representative centroid for the label.
 *
 * Two geometries rather than a `symbol` layer over the polygon, because MapLibre places a polygon
 * label at the shape's *pole of inaccessibility*, which for a crescent-shaped bay can land on the
 * far side of a headland. The stored centroid is already a guaranteed-on-water representative point
 * (D48's `pointOnFeature`), so using it puts the name on the ice it names.
 */
export function subAreasToFeatureCollection(
  subAreas: readonly MappableSubArea[],
): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: subAreas.flatMap((subArea) => [
      {
        type: 'Feature' as const,
        geometry: subArea.polygon,
        properties: { _id: subArea._id, waterBodyId: subArea.waterBodyId, name: subArea.name },
      },
      {
        type: 'Feature' as const,
        geometry: {
          type: 'Point' as const,
          coordinates: [subArea.centroid.lng, subArea.centroid.lat],
        },
        properties: {
          _id: subArea._id,
          waterBodyId: subArea.waterBodyId,
          name: subArea.name,
          label: true,
        },
      },
    ]),
  };
}

/** A put-in marker as `putIns.listForBody` returns it — a routable coord + its provenance. */
export interface MappablePutIn {
  coord: { lat: number; lng: number };
  source: 'derived' | 'osm' | 'official';
  /** OSM's name for the launch (A06d §1.3), where it has one — what makes a pin worth tapping. */
  name?: string;
}

/**
 * Put-in markers → a GeoJSON `FeatureCollection` for the map's `put-in-markers` source (Phase 04,
 * decision #7). Each point carries its `source` so the layer can style `official` (accurate) markers
 * distinctly from `derived` (approximate) clusters.
 */
export function putInsToFeatureCollection(
  markers: readonly MappablePutIn[],
): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: markers.map((m) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [m.coord.lng, m.coord.lat] },
      properties: { source: m.source, ...(m.name ? { name: m.name } : {}) },
    })),
  };
}

/** MapLibre `LngLatBounds` (structural) → our `{ minLat, … }` bbox, the settled viewport's. */
export function boundsToViewport(bounds: {
  getWest(): number;
  getSouth(): number;
  getEast(): number;
  getNorth(): number;
}): BBox {
  return {
    minLng: bounds.getWest(),
    minLat: bounds.getSouth(),
    maxLng: bounds.getEast(),
    maxLat: bounds.getNorth(),
  };
}

/**
 * The integer zoom the D49 filter keys off (the map tiles' and the bays' `zoom`). `minVisibleZoom`
 * is a whole-number bucket and the server keeps bodies with `minVisibleZoom <= zoom`, so we floor
 * the map's fractional zoom: a body surfaces the moment the map reaches its bucket, never a level late.
 */
export function zoomForViewport(mapZoom: number): number {
  return Math.floor(mapZoom);
}

/** Zoom used when framing on the device location (D12/D20) — regional, not street-level. */
export const GEOLOCATION_FRAME_ZOOM = 11;

/**
 * Initial framing for a device geolocation fix (D12/D20). Returns `{ center, zoom }` when the fix
 * falls inside the pilot region (the only data we have), else `null` so the caller keeps the
 * default regional framing — a skater in California shouldn't be dropped onto empty ocean. Pure so
 * the "in region?" decision is tested without the browser Geolocation API (that stays in the shell).
 */
export function frameForCoord(
  coord: { lat: number; lng: number },
  region: [[number, number], [number, number]] = NORTHEAST_REGION_BOUNDS,
  zoom: number = GEOLOCATION_FRAME_ZOOM,
): { center: [number, number]; zoom: number } | null {
  const [[minLng, minLat], [maxLng, maxLat]] = region;
  const inRegion =
    coord.lng >= minLng && coord.lng <= maxLng && coord.lat >= minLat && coord.lat <= maxLat;
  return inRegion ? { center: [coord.lng, coord.lat], zoom } : null;
}

/**
 * `maxBounds` for a lake editor: the body's bbox plus a margin (Decision 5).
 *
 * The margin is a fraction of the body's own extent rather than a fixed number of degrees, so a cove
 * and Champlain both get a usable amount of shoreline context instead of one being suffocated and the
 * other framed on nothing. Clamped to a small floor, because a zero-extent bbox (a degenerate row)
 * would otherwise produce bounds MapLibre rejects.
 */
export function boundsForBody(
  bbox: BBox,
  marginFraction = 0.15,
): [[number, number], [number, number]] {
  const latSpan = Math.max(bbox.maxLat - bbox.minLat, 0.002);
  const lngSpan = Math.max(bbox.maxLng - bbox.minLng, 0.002);
  const latPad = latSpan * marginFraction;
  const lngPad = lngSpan * marginFraction;
  return [
    [bbox.minLng - lngPad, bbox.minLat - latPad],
    [bbox.maxLng + lngPad, bbox.maxLat + latPad],
  ];
}

/** The source the landmark labels ride (D202). */
export const LANDMARK_SOURCE_ID = 'landmark-labels';

/**
 * The landmark label layer (D202) — text, never a marker: no circle, no icon, no click handler,
 * because a landmark has no page to open. Regular weight where a bay name is italic, so "Apple
 * Island" and "Malletts Bay" read as two kinds of name, and one step smaller: a landmark is a
 * reference, the bay is the place.
 *
 * Each feature carries its own `minZoom` (`landmarkLabelMinZoom` — its footprint's size or its
 * prominence) and the filter holds it back until then. MapLibre evaluates a filter's zoom at the
 * integer tile zoom, so that `minZoom` is a whole zoom (rounded up in core). `symbol-sort-key` is the negated
 * prominence, so where two names collide the one skaters use more is placed first and the other
 * waits — the founder's "reveal the important ones first" without a rule per kind. Validated in a
 * test because an invalid layer does not draw and does not say so: MapLibre logs and declines.
 */
export function landmarkLabelLayer(
  palette: (typeof SUB_AREA_PALETTE)[keyof typeof SUB_AREA_PALETTE],
): StyleSpecification['layers'][number] {
  return {
    id: 'landmark-label',
    type: 'symbol',
    source: LANDMARK_SOURCE_ID,
    filter: ['<=', ['get', 'minZoom'], ['zoom']],
    layout: {
      'text-field': ['get', 'name'],
      'text-size': 11,
      'text-font': ['Noto Sans Regular'],
      'text-max-width': 8,
      'symbol-sort-key': ['get', 'sortKey'],
      'text-allow-overlap': false,
      'text-optional': true,
    },
    paint: {
      'text-color': palette.label,
      'text-halo-color': palette.halo,
      'text-halo-width': 1.2,
      'text-opacity': 0.85,
    },
  };
}
