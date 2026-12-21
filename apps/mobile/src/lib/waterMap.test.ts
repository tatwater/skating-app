import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import {
  isActiveRow,
  type MapRow,
  mapRowFieldsOf,
  type OutlineLookup,
  outlineKey,
  type PartialStandingInput,
  type StandingInput,
  trackMarkFilter,
  trackMarkLevels,
  trackMarkPaint,
} from '@skating/core';
import { describe, expect, it } from 'vitest';
import {
  boundsToViewport,
  buildMapStyle,
  DEMO_PMTILES_URL,
  frameForCoord,
  MAP_FLAVORS,
  type MappableSubArea,
  mapRowsToFeatureCollection,
  OSM_ATTRIBUTION,
  putInsToFeatureCollection,
  subAreasToFeatureCollection,
  TRACK_PALETTE,
  zoomForViewport,
} from './waterMap';

describe('the community tracks’ marks on the phone (D486)', () => {
  it('validate against the phone’s own style spec, in both flavors', () => {
    // A layer the native renderer can't parse draws nothing and says nothing: the check is here.
    for (const color of Object.values(TRACK_PALETTE)) {
      const errors = validateStyleMin({
        version: 8,
        sources: { tracks: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
        layers: trackMarkLevels().map((level) => ({
          id: level.id,
          type: 'circle',
          source: 'tracks',
          minzoom: level.minzoom,
          maxzoom: level.maxzoom,
          filter: trackMarkFilter(level),
          paint: trackMarkPaint(color, level),
        })),
      } as never);
      expect(errors.map((e) => `${e.message}`)).toEqual([]);
    }
  });
});

describe('putInsToFeatureCollection', () => {
  it('maps markers to points carrying their source', () => {
    const fc = putInsToFeatureCollection([
      { coord: { lat: 44, lng: -72 }, source: 'official' },
      { coord: { lat: 45, lng: -73 }, source: 'derived' },
    ]);
    expect(fc.features).toHaveLength(2);
    expect(fc.features[0]?.geometry).toEqual({ type: 'Point', coordinates: [-72, 44] });
    expect(fc.features[0]?.properties?.source).toBe('official');
  });

  /** The `osm` rung and its name (A06d §1.3) — the same assertion web's helper carries, so the two
   *  clients cannot drift on what an imported launch looks like to a layer. */
  it('carries the osm rung and its name through to the layer', () => {
    const fc = putInsToFeatureCollection([
      { coord: { lat: 44, lng: -72 }, source: 'osm', name: 'Town Beach' },
      { coord: { lat: 45, lng: -73 }, source: 'osm' },
    ]);
    expect(fc.features[0]?.properties?.source).toBe('osm');
    expect(fc.features[0]?.properties?.name).toBe('Town Beach');
    expect(fc.features[1]?.properties && 'name' in fc.features[1].properties).toBe(false);
  });

  it('is empty for no markers', () => {
    expect(putInsToFeatureCollection([]).features).toHaveLength(0);
  });
});

describe('buildMapStyle', () => {
  const WORLD = 'https://example.com/world.pmtiles';

  it('wires the Protomaps pmtiles source with the ODbL attribution and themed layers', () => {
    const style = buildMapStyle({ regionUrl: DEMO_PMTILES_URL, flavor: MAP_FLAVORS.light });
    expect(style.version).toBe(8);
    // Native MapLibre reads pmtiles directly via the pmtiles:// scheme (no JS protocol).
    const source = style.sources.protomaps as { url: string; attribution: string };
    expect(source.url).toBe(`pmtiles://${DEMO_PMTILES_URL}`);
    expect(source.attribution).toBe(OSM_ATTRIBUTION);
    expect(style.layers.length).toBeGreaterThan(0);
  });

  it('selects the dark sprite for the dark flavor', () => {
    expect(buildMapStyle({ regionUrl: DEMO_PMTILES_URL, flavor: MAP_FLAVORS.dark }).sprite).toMatch(
      /\/dark$/,
    );
    expect(
      buildMapStyle({ regionUrl: DEMO_PMTILES_URL, flavor: MAP_FLAVORS.light }).sprite,
    ).toMatch(/\/light$/);
  });

  it('adds the whole-planet overview as a second source and masks between the two', () => {
    const style = buildMapStyle({ regionUrl: DEMO_PMTILES_URL, worldUrl: WORLD });
    expect(style.sources.world).toMatchObject({ type: 'vector', url: `pmtiles://${WORLD}` });
    const ids = style.layers.map((l) => l.id);
    const at = (id: string) => ids.indexOf(id);
    expect(at('world_earth')).toBeLessThan(at('roads_highway'));
    expect(at('roads_highway')).toBeLessThan(at('region-mask-land'));
    expect(at('region-mask-land')).toBeLessThan(at('world_boundaries'));
  });

  it('carries the region mask as local geojson, so an offline map still stops at the border', () => {
    const style = buildMapStyle({ regionUrl: 'file:///data/basemap.pmtiles' });
    const mask = style.sources['region-mask'] as { type: string; data: GeoJSON.FeatureCollection };
    expect(mask.type).toBe('geojson');
    expect(mask.data.features.length).toBeGreaterThan(0);
  });

  it('keeps the mask a thousandth short of opaque, or it cannot hide a label', () => {
    // Same renderer rule as web: an opaque fill is drawn in an earlier pass than every symbol, so
    // an opaque mask never covers a label. Mirrored here because the two style builders are twins.
    const style = buildMapStyle({ regionUrl: DEMO_PMTILES_URL, worldUrl: WORLD });
    const masks = style.layers.filter((l) => l.id.startsWith('region-mask-'));
    expect(masks).toHaveLength(3);
    for (const layer of masks) {
      const opacity = (layer as unknown as { paint: Record<string, number> }).paint['fill-opacity'];
      expect(opacity).toBeLessThan(1);
    }
  });

  it('validates against the style spec — a bad filter blanks the whole map, not one layer', () => {
    // Mirrors web. The blank-map regression this catches was found on a device, not in a test.
    const errors = validateStyleMin(
      buildMapStyle({
        regionUrl: DEMO_PMTILES_URL,
        worldUrl: WORLD,
        flavor: MAP_FLAVORS.dark,
      }) as never,
    );
    expect(errors.map((e) => `${e.message}`)).toEqual([]);
  });

  it('renders from a local archive with no overview rather than failing', () => {
    const alone = buildMapStyle({ regionUrl: 'file:///data/basemap.pmtiles' });
    expect(alone.sources.world).toBeUndefined();
    expect(alone.layers.length).toBeGreaterThan(0);
  });
});

/**
 * Today's feature builder, frozen as the oracle (it was `waterBodiesToFeatureCollection`, fed whole
 * bodies by `listInViewport`): the map-row builder must draw the same features for the same bodies.
 */
function todaysFeatures(
  bodies: readonly (PartialStandingInput & {
    _id: string;
    name: string;
    type: string;
    polygon: GeoJSON.Geometry;
  })[],
  selfFlaggedIds: ReadonlySet<string> = new Set(),
  weatherDimmedIds: ReadonlySet<string> = new Set(),
): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: bodies.map((body) => ({
      type: 'Feature',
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

const square = (lng: number, lat: number, d = 0.01): GeoJSON.Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [lng, lat],
      [lng + d, lat],
      [lng + d, lat + d],
      [lng, lat + d],
      [lng, lat],
    ],
  ],
});

/** A body as the server stores it, every standing the map dims for. */
function body(id: string, over: Partial<StandingInput> = {}) {
  return {
    _id: id,
    name: `Lake ${id}`,
    type: 'lakePond' as const,
    polygon: square(-73 + Number(id.slice(2)) / 10, 44),
    centroid: { lat: 44.005, lng: -73 },
    bbox: { minLat: 44, minLng: -73, maxLat: 44.01, maxLng: -72.99 },
    dedupStatus: 'clean' as const,
    ...over,
  };
}

/** The row the server cuts from a body (core's one rule) and a lookup holding its full outline. */
function rowOf(b: ReturnType<typeof body>, stamp = 's1'): MapRow {
  return { id: b._id, ...mapRowFieldsOf(b, { stamp, coarseVertices: 5, fullVertices: 5 }) };
}

describe('mapRowsToFeatureCollection', () => {
  const bodies = [
    body('wb1'),
    body('wb2', { publicAccess: { verdict: 'none', decidedAt: 1 } }),
    body('wb3', { publicAccess: { verdict: 'open', decidedAt: 1 } }),
    body('wb4', { removedAt: 1, removalReason: 'junk' }),
    body('wb5', { dormant: { since: 1, reason: 'inactive' } }),
    body('wb6', { reviewStatus: 'pending' }),
    body('wb7', { dedupStatus: 'suspected_duplicate' }),
  ];
  const rows = bodies.map((b) => rowOf(b));
  const full = new Map(bodies.map((b) => [outlineKey(b._id, 's1', 'full'), b.polygon]));
  const lookup: OutlineLookup = (id, stamp, lod) => full.get(outlineKey(id, stamp, lod));

  it('draws the same features as today for the same bodies — dim, flags and all', () => {
    const flagged = new Set(['wb1', 'wb4']);
    const dimmed = new Set(['wb3', 'wb5']);
    expect(mapRowsToFeatureCollection(rows, lookup, 'full', flagged, dimmed)).toEqual(
      todaysFeatures(bodies, flagged, dimmed),
    );
    expect(mapRowsToFeatureCollection(rows, lookup, 'full')).toEqual(todaysFeatures(bodies));
  });

  it('dims every non-active standing (A07b): dormant, no public access and removed', () => {
    const inactive = mapRowsToFeatureCollection(rows, lookup, 'full').features.map(
      (f) => f.properties?.inactive,
    );
    expect(inactive).toEqual([false, true, false, true, true, false, false]);
  });

  it('keeps every property present, never absent (A06f: the dim expression compares to true)', () => {
    const [feature] = mapRowsToFeatureCollection(rows.slice(0, 1), lookup, 'full').features;
    expect(feature?.properties).toEqual({
      _id: 'wb1',
      name: 'Lake wb1',
      type: 'lakePond',
      inactive: false,
      selfFlagged: false,
      weatherDimmed: false,
    });
  });

  it('draws from the other level while this one loads, and not at all with neither held', () => {
    const coarse = square(0, 0, 1);
    const only: OutlineLookup = (id, _stamp, lod) =>
      id === 'wb1' && lod === 'coarse' ? coarse : undefined;
    const fc = mapRowsToFeatureCollection(rows.slice(0, 2), only, 'full');
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0]?.geometry).toBe(coarse);
  });

  it('reads the outline under the row’s own stamp (a redrawn lake draws its new shore)', () => {
    const moved = rowOf(bodies[0] as ReturnType<typeof body>, 's2');
    expect(mapRowsToFeatureCollection([moved], lookup, 'full').features).toEqual([]);
  });

  it('is empty for no rows', () => {
    expect(mapRowsToFeatureCollection([], lookup, 'coarse').features).toEqual([]);
  });
});

describe('boundsToViewport', () => {
  it('maps [west, south, east, north] to the bbox query arg', () => {
    expect(boundsToViewport([-73.3, 44.4, -73.0, 44.6])).toEqual({
      minLng: -73.3,
      minLat: 44.4,
      maxLng: -73.0,
      maxLat: 44.6,
    });
  });
});

describe('zoomForViewport', () => {
  it('floors fractional zoom so a body surfaces the moment its bucket is reached', () => {
    expect(zoomForViewport(8.9)).toBe(8);
    expect(zoomForViewport(12)).toBe(12);
  });
});

describe('frameForCoord', () => {
  it('frames a fix inside the pilot region', () => {
    const frame = frameForCoord({ lat: 44.46, lng: -73.15 });
    expect(frame).not.toBeNull();
    expect(frame?.center).toEqual([-73.15, 44.46]);
  });

  it('returns null for a fix outside the region (keep the default framing)', () => {
    expect(frameForCoord({ lat: 37.77, lng: -122.42 })).toBeNull();
  });

  it('includes the wider Northeast region (Phase 02b) that the old VT-only bounds excluded', () => {
    expect(frameForCoord({ lat: 43.66, lng: -70.25 })).not.toBeNull(); // Portland, ME
    expect(frameForCoord({ lat: 42.89, lng: -78.88 })).not.toBeNull(); // Buffalo, NY
  });
});

describe('subAreasToFeatureCollection', () => {
  const subAreas: MappableSubArea[] = [
    {
      _id: 'sa_1',
      waterBodyId: 'body_1',
      name: 'Malletts Bay',
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [-73.2, 44.2],
            [-73.0, 44.2],
            [-73.0, 44.4],
            [-73.2, 44.4],
            [-73.2, 44.2],
          ],
        ],
      },
      centroid: { lat: 44.3, lng: -73.1 },
    },
  ];

  it('emits an outline feature and a separate label point per bay', () => {
    const fc = subAreasToFeatureCollection(subAreas);
    expect(fc.features).toHaveLength(2);
    expect(fc.features[0]?.geometry.type).toBe('Polygon');
    expect(fc.features[0]?.properties?.label).toBeUndefined();
    // The label rides its own point rather than the polygon, because MapLibre would otherwise place
    // it at the pole of inaccessibility — which for a crescent bay can land past a headland. The
    // stored centroid is a guaranteed-on-water representative point (D48).
    expect(fc.features[1]?.geometry).toEqual({ type: 'Point', coordinates: [-73.1, 44.3] });
    expect(fc.features[1]?.properties?.label).toBe(true);
  });

  it('carries the parent id, so a tap resolves to the lake rather than the bay', () => {
    const fc = subAreasToFeatureCollection(subAreas);
    for (const feature of fc.features) {
      expect(feature.properties?.waterBodyId).toBe('body_1');
      expect(feature.properties?.name).toBe('Malletts Bay');
    }
  });

  it('is empty for no sub-areas — the case for all but a handful of lakes', () => {
    expect(subAreasToFeatureCollection([]).features).toEqual([]);
  });
});
