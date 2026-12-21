import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import {
  type MapOutline,
  type MapRow,
  mapRowFieldsOf,
  type OutlineLod,
  type OutlineLookup,
  outlineKey,
  type WaterBodyClass,
} from '@skating/core';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { skaterLayers } from '../components/skater/map/mapLayers';
import { mapPalette } from '../components/skater/map/mapPalette';
import { GLYPH_FONT_STACKS, GLYPHS_URL, HOSTED_GLYPH_STACKS, MAP_FONTS } from './mapFonts';
import { addReviewLayers } from './reviewMarkers';
import {
  boundsToViewport,
  buildMapStyle,
  frameForCoord,
  GEOLOCATION_FRAME_ZOOM,
  heldOutline,
  LANDMARK_SOURCE_ID,
  landmarkLabelLayer,
  type MappableBody,
  type MappableSubArea,
  mapEarth,
  mapRowsToFeatureCollection,
  NORTHEAST_REGION_BOUNDS,
  OSM_ATTRIBUTION,
  putInsToFeatureCollection,
  SUB_AREA_PALETTE,
  subAreasToFeatureCollection,
  waterBodiesToFeatureCollection,
  zoomForViewport,
} from './waterMap';

/**
 * Every font stack a layer can ask for: its `text-font`, and the `text-font` of each section of a
 * `format` expression in its `text-field` (`@protomaps/basemaps` sets Devanagari that way). A value
 * is a plain list, or the lists inside an expression's `literal`s; an expression's own operands
 * (`['get', 'script']`) are not stacks.
 */
function fontStacks(layers: readonly unknown[]): string[][] {
  const found: string[][] = [];
  const stacksIn = (value: unknown, top: boolean): void => {
    if (!Array.isArray(value)) return;
    if (value[0] === 'literal') {
      found.push(value[1] as string[]);
    } else if (top && value.every((v) => typeof v === 'string')) {
      found.push(value as string[]);
    } else {
      for (const arg of value.slice(1)) stacksIn(arg, false);
    }
  };
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
    } else if (value !== null && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        if (key === 'text-font') stacksIn(inner, true);
        else visit(inner);
      }
    }
  };
  for (const layer of layers) visit((layer as { layout?: unknown }).layout);
  return found;
}

describe('the map’s label fonts', () => {
  it('come from our own storage, under a dated folder', () => {
    expect(GLYPHS_URL).toMatch(
      /^https:\/\/tiles\.gliapp\.co\/fonts\/\d{8}\/\{fontstack\}\/\{range\}\.pbf$/,
    );
    expect(buildMapStyle({ regionUrl: 'https://example.com/r.pmtiles' }).glyphs).toBe(GLYPHS_URL);
  });

  it('name each hosted stack by what was uploaded, and every face the map uses is one of them', () => {
    // A stack's record is the digest the check script compares the bucket's copy against
    // (`scripts/basemap/glyphs/check.mjs`); a name without one has no files behind it.
    for (const digest of Object.values(HOSTED_GLYPH_STACKS))
      expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set(Object.values(HOSTED_GLYPH_STACKS)).size).toBe(GLYPH_FONT_STACKS.length);
    for (const face of Object.values(MAP_FONTS)) expect(GLYPH_FONT_STACKS).toContain(face);
  });

  it('are asked for only by a stack that was uploaded, one font to a stack', () => {
    // A two-font `text-font` is requested as one comma-joined stack, which isn't in the bucket.
    // Left out: the old lake editor's own label layer (`LakeEditorMap.tsx`, being retired), which
    // adds its layer inline; it names `MAP_FONTS.regular`, and a guard (`mapFontStacks.test.ts`)
    // keeps every layer in the web app naming its stack through `MAP_FONTS`.
    const reviewLayers: unknown[] = [];
    addReviewLayers(
      { addSource: vi.fn(), addLayer: (l: unknown) => reviewLayers.push(l) } as never,
      '#000',
    );
    const layers = [
      ...(['white', 'dark'] as const).flatMap((flavor) => [
        ...buildMapStyle({ regionUrl: 'https://e.test/r.pmtiles', flavor }).layers,
        ...buildMapStyle({
          regionUrl: 'https://e.test/r.pmtiles',
          worldUrl: 'https://e.test/w.pmtiles',
          flavor,
        }).layers,
        ...skaterLayers(mapPalette(flavor), true),
      ]),
      landmarkLabelLayer(SUB_AREA_PALETTE.white),
      ...reviewLayers,
    ];
    const stacks = fontStacks(layers);
    // The walk found the basemap's labels and ours, and the basemap's Devanagari switch.
    expect(stacks.length).toBeGreaterThan(20);
    expect(new Set(stacks.flat())).toEqual(new Set(GLYPH_FONT_STACKS));
    for (const stack of stacks) expect(stack).toHaveLength(1);
  });

  it('set the basemap in Saira by role: places upright, water in italics, shields in Medium', () => {
    const { layers } = buildMapStyle({ regionUrl: 'https://e.test/r.pmtiles' });
    const fontsOf = (id: string) => {
      const layer = layers.find((l) => l.id === id);
      expect(layer, id).toBeDefined();
      return new Set(fontStacks([layer]).flat());
    };
    // Every water name (a lake's, a river's, the sea's) is italic; its second line, a name in
    // another script, keeps the Regular the generator gives it.
    for (const id of ['water_label_lakes', 'water_waterway_label', 'water_label_ocean']) {
      expect(fontsOf(id).has(MAP_FONTS.italic), id).toBe(true);
    }
    expect(fontsOf('roads_shields')).toEqual(new Set([MAP_FONTS.medium]));
    expect(fontsOf('places_locality')).toContain(MAP_FONTS.regular);
    expect(fontsOf('places_locality')).toContain(MAP_FONTS.medium);
    // Nothing on the map is still asking for Protomaps' Noto stacks, which aren't in this folder.
    const all = fontStacks(layers).flat();
    expect(all.filter((f) => f.startsWith('Noto Sans') && !f.includes('Devanagari'))).toEqual([]);
  });
});

describe('buildMapStyle', () => {
  const REGION = 'https://example.com/vt.pmtiles';
  const WORLD = 'https://example.com/world.pmtiles';
  const style = buildMapStyle({ regionUrl: REGION, worldUrl: WORLD });
  const ids = () => style.layers.map((l) => l.id);

  it('is a v8 style with the Protomaps pmtiles source', () => {
    expect(style.version).toBe(8);
    expect(style.sources.protomaps).toMatchObject({
      type: 'vector',
      url: `pmtiles://${REGION}`,
    });
  });

  it('carries OSM attribution on the basemap source (ODbL launch gate)', () => {
    expect((style.sources.protomaps as { attribution?: string }).attribution).toBe(OSM_ATTRIBUTION);
  });

  it('includes basemap layers and font/sprite assets', () => {
    expect(Array.isArray(style.layers)).toBe(true);
    expect(style.layers.length).toBeGreaterThan(0);
    expect(style.glyphs).toContain('{fontstack}');
    expect(style.sprite).toBeTruthy();
  });

  it('defaults to the wintery white flavor and its light sprite (D6/D34)', () => {
    expect(style.sprite).toContain('/light');
  });

  it('uses the dark sprite for the dark flavor', () => {
    expect(buildMapStyle({ regionUrl: REGION, flavor: 'dark' }).sprite).toContain('/dark');
  });

  it('adds the whole-planet overview as a second source', () => {
    expect(style.sources.world).toMatchObject({ type: 'vector', url: `pmtiles://${WORLD}` });
  });

  it('carries the region mask as a local geojson source, needing no network', () => {
    const mask = style.sources['region-mask'] as { type: string; data: GeoJSON.FeatureCollection };
    expect(mask.type).toBe('geojson');
    expect(mask.data.features.length).toBeGreaterThan(0);
    // Sea underneath, land over it, lakes on top — together they tile the neighborhood, so a
    // label overhanging Long Island Sound has something over it too.
    const kinds = new Set(mask.data.features.map((f) => f.properties?.kind));
    expect(kinds).toEqual(new Set(['sea', 'land', 'water']));
  });

  it('draws the mask over regional detail but under the borders and names', () => {
    const at = (id: string) => ids().indexOf(id);
    expect(at('world_earth')).toBeLessThan(at('roads_highway'));
    expect(at('roads_highway')).toBeLessThan(at('region-mask-land'));
    expect(at('region-mask-land')).toBeLessThan(at('world_boundaries'));
  });

  it('paints the mask in the map\u2019s own land and the flavor\u2019s water, not a gray of its own', () => {
    const light = buildMapStyle({ regionUrl: REGION, worldUrl: WORLD, flavor: 'white' });
    const fill = (style: ReturnType<typeof buildMapStyle>) =>
      (
        style.layers.find((l) => l.id === 'region-mask-land') as unknown as {
          paint: Record<string, string>;
        }
      ).paint['fill-color'];
    // The land is ours, not Protomaps': its `white` flavor paints earth #ffffff, which is the
    // skater light field exactly, so the map pane had no edge against the sidebar (founder,
    // 2026-11-09). The mask has to follow the basemap or the clip line shows as a seam.
    expect(fill(light)).toBe(mapEarth('white'));
    expect(fill(light)).not.toBe('#ffffff');
    expect(fill(buildMapStyle({ regionUrl: REGION, worldUrl: WORLD, flavor: 'dark' }))).toBe(
      mapEarth('dark'),
    );
  });

  it('paints the viewport-wide background in the land token too, in both composition paths', () => {
    // The generator keys `background` on its own flavor field, not on `earth`, and `white` sets it
    // to #ffffff — the skater light field. A background layer paints the whole viewport regardless
    // of its source, so that is what the pane shows before the earth tiles land: override only
    // `earth` and the edgeless pane the token exists to fix comes back on every pan.
    const bg = (style: ReturnType<typeof buildMapStyle>) =>
      style.layers
        .filter((l) => l.type === 'background')
        .map((l) => (l as unknown as { paint: Record<string, string> }).paint['background-color']);
    for (const flavor of ['white', 'dark'] as const) {
      expect(bg(buildMapStyle({ regionUrl: REGION, worldUrl: WORLD, flavor }))).toEqual([
        mapEarth(flavor),
      ]);
      // And with no world archive, where the regional set keeps its own background.
      expect(bg(buildMapStyle({ regionUrl: REGION, flavor }))).toEqual([mapEarth(flavor)]);
    }
    expect(mapEarth('white')).not.toBe('#ffffff');
  });

  it('keeps the mask a thousandth short of opaque, or it cannot hide a label', () => {
    // MapLibre sends a fill to the opaque render pass only at exactly opacity 1, and symbols render
    // in the translucent pass afterwards with depth testing off — so an opaque mask draws *under*
    // the labels it exists to cover, however late it sits in the layer order. Every town in Québec
    // rendered straight through the first version of this.
    const masks = style.layers.filter((l) => l.id.startsWith('region-mask-'));
    expect(masks).toHaveLength(3);
    for (const layer of masks) {
      const opacity = (layer as unknown as { paint: Record<string, number> }).paint['fill-opacity'];
      expect(opacity).toBeLessThan(1);
      expect(opacity).toBeGreaterThan(0.99);
    }
  });

  it('draws the sea beneath the land, so land reads as land and not as water', () => {
    const at = (id: string) => ids().indexOf(id);
    expect(at('region-mask-sea')).toBeLessThan(at('region-mask-land'));
    expect(at('region-mask-land')).toBeLessThan(at('region-mask-water'));
  });

  it('admits our own border towns to the label filter and refuses the neighbors', () => {
    // The one assertion that catches a filter outline generated inside-out or too tight: it is a
    // real point-in-polygon test against the shipped geometry, not a shape check.
    // The flavor gives this layer its own filter, so ours is ANDed on the end rather than alone.
    const filter = (
      style.layers.find((l) => l.id === 'places_locality') as unknown as { filter: unknown[] }
    ).filter;
    const within = (filter[0] === 'all' ? filter.slice(1) : [filter]).find(
      (clause): clause is [string, GeoJSON.Polygon] =>
        Array.isArray(clause) && clause[0] === 'within',
    );
    expect(within, 'the town-label layer carries a within filter').toBeDefined();
    const outline = (within as [string, GeoJSON.Polygon])[1];
    const inside = (lng: number, lat: number) =>
      booleanPointInPolygon([lng, lat], outline as never);

    // Ours, including the ones close enough to the line to be lost by a filter that shrank.
    for (const [name, lng, lat] of [
      ['Manhattan', -73.97, 40.78],
      ['Burlington VT', -73.21, 44.48],
      ['Pittsfield MA', -73.25, 42.45],
      ['Port Jervis NY', -74.69, 41.37],
      ['Calais ME', -67.28, 45.19],
    ] as const) {
      expect(inside(lng, lat), name).toBe(true);
    }
    // Theirs — the labels in the screenshots that started all this.
    for (const [name, lng, lat] of [
      ['Jersey City NJ', -74.08, 40.73],
      ['Providence RI', -71.41, 41.82],
      ['Hartford CT', -72.68, 41.76],
      ['Trois-Rivieres QC', -72.55, 46.34],
      ['Scranton PA', -75.66, 41.41],
    ] as const) {
      expect(inside(lng, lat), name).toBe(false);
    }
  });

  it('never puts a `within` filter on a polygon-sourced label layer', () => {
    // `within` supports Point and LineString only; given a polygon it warns and evaluates false, so
    // the filter deletes the layer instead of filtering it. This shipped, and it took every lake
    // name off the map inside our own region — the one label class this app can least afford to
    // lose, since the basemap is the only thing that draws it (we label bays, not lakes).
    //
    // Asserted against the real flavor rather than a fixture, so a Protomaps change that moves a
    // label onto a polygon source fails here rather than on a device.
    const POLYGON_SOURCES = new Set(['water', 'earth', 'buildings', 'landuse']);
    const filtered = style.layers.filter((l) =>
      JSON.stringify((l as { filter?: unknown }).filter ?? null).includes('"within"'),
    );
    expect(filtered.length).toBeGreaterThan(0);
    for (const layer of filtered) {
      const source = (layer as { 'source-layer'?: string })['source-layer'];
      expect(POLYGON_SOURCES.has(source ?? ''), `${layer.id} reads ${source}`).toBe(false);
    }
    // And the lake names specifically are still drawn, unfiltered, below the mask.
    const lakes = style.layers.find((l) => l.id === 'water_label_lakes');
    expect(lakes, 'the basemap still labels lakes').toBeDefined();
    expect(JSON.stringify((lakes as { filter?: unknown }).filter ?? null)).not.toContain('within');
    expect(ids().indexOf('water_label_lakes')).toBeLessThan(ids().indexOf('region-mask-land'));
  });

  it('validates against the style spec — a bad filter blanks the whole map, not one layer', () => {
    // This test exists because a `["all", <legacy>, ["within", …]]` filter shipped once and MapLibre
    // rejected the entire style: no basemap, no water, nothing. A layer-level mistake is a layer
    // that looks wrong; a filter-level one is a black screen, so the composed style gets validated
    // rather than eyeballed.
    const errors = validateStyleMin(
      buildMapStyle({ regionUrl: REGION, worldUrl: WORLD, flavor: 'dark' }) as never,
    );
    expect(errors.map((e) => `${e.message}`)).toEqual([]);
  });

  it('renders without an overview archive rather than failing', () => {
    const alone = buildMapStyle({ regionUrl: REGION });
    expect(alone.sources.world).toBeUndefined();
    expect(alone.layers.length).toBeGreaterThan(0);
    // The mask still ships — it is local data, and hiding the bleed does not need the overview.
    expect(alone.layers.some((l) => l.id === 'region-mask-land')).toBe(true);
  });
});

describe('waterBodiesToFeatureCollection', () => {
  const bodies: MappableBody[] = [
    {
      _id: 'body_1',
      name: 'Lake Champlain',
      type: 'lake',
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [-73.3, 44.4],
            [-73.3, 44.5],
            [-73.2, 44.5],
            [-73.2, 44.4],
            [-73.3, 44.4],
          ],
        ],
      },
    },
  ];

  it('wraps each body as a Feature with a numeric id and metadata as properties', () => {
    const collection = waterBodiesToFeatureCollection(bodies);
    expect(collection.type).toBe('FeatureCollection');
    expect(collection.features).toHaveLength(1);
    const feature = collection.features[0];
    expect(feature?.id).toBe(0);
    expect(feature?.geometry).toEqual(bodies[0]?.polygon);
    expect(feature?.properties).toEqual({
      _id: 'body_1',
      name: 'Lake Champlain',
      type: 'lake',
      // Always present, never absent (A06f): the dim expression compares against `true`, and a missing
      // property would evaluate to null inside an `any`, which throws rather than reading as false.
      inactive: false,
      selfFlagged: false,
      weatherDimmed: false,
    });
  });

  it('produces an empty collection for no bodies', () => {
    expect(waterBodiesToFeatureCollection([]).features).toHaveLength(0);
  });

  describe('standing (A06f → A07b)', () => {
    const inactive = (over: Record<string, unknown>) =>
      waterBodiesToFeatureCollection([{ ...(bodies[0] as (typeof bodies)[number]), ...over }])
        .features[0]?.properties?.inactive;

    it('marks a body a moderator ruled shut', () => {
      expect(inactive({ publicAccess: { verdict: 'none', decidedAt: 1 } })).toBe(true);
    });

    it('leaves an “open” ruling undimmed — it changes no pixel', () => {
      expect(inactive({ publicAccess: { verdict: 'open', decidedAt: 1 } })).toBe(false);
    });

    it('marks a removed body and a dormant one the same way', () => {
      expect(inactive({ removedAt: 1 })).toBe(true);
      expect(inactive({ dormant: { since: 1, reason: 'not_in_campaign' } })).toBe(true);
    });

    it('marks the viewer’s own reports, and nobody else’s body', () => {
      const collection = waterBodiesToFeatureCollection(bodies, new Set(['body_1']));
      expect(collection.features[0]?.properties?.selfFlagged).toBe(true);
      expect(waterBodiesToFeatureCollection(bodies).features[0]?.properties?.selfFlagged).toBe(
        false,
      );
    });
  });
});

// ── The skater map from map rows and outlines (B01-3x) ─────────────────────────────────────────

const square = (lng: number, lat: number, d = 0.02): GeoJSON.Polygon => ({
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

/** A whole stored body, as the old viewport read served it, with what a map row is cut from. */
type FixtureBody = MappableBody & {
  type: WaterBodyClass;
  dedupStatus: NonNullable<MappableBody['dedupStatus']>;
  polygon: MapOutline;
  centroid: { lat: number; lng: number };
  bbox: { minLat: number; minLng: number; maxLat: number; maxLng: number };
};

const fixtureBody = (id: string, lng: number, over: Partial<FixtureBody> = {}): FixtureBody => ({
  _id: id,
  name: id,
  type: 'lakePond',
  dedupStatus: 'clean',
  polygon: square(lng, 43.6),
  centroid: { lat: 43.61, lng: lng + 0.01 },
  bbox: { minLat: 43.6, minLng: lng, maxLat: 43.62, maxLng: lng + 0.02 },
  ...over,
});

/** The body's map row, cut by the server's one rule. */
const rowOf = (body: FixtureBody, stamp = 's1'): MapRow => ({
  id: body._id,
  ...mapRowFieldsOf(body, { stamp, coarseVertices: 5, fullVertices: 5 }),
});

/** A device's outline store, by `outlineKey`. */
function lookup(
  entries: [id: string, stamp: string, lod: OutlineLod, MapOutline][],
): OutlineLookup {
  const held = new Map(
    entries.map(([id, stamp, lod, outline]) => [outlineKey(id, stamp, lod), outline]),
  );
  return (id, stamp, lod) => held.get(outlineKey(id, stamp, lod));
}

const NONE: ReadonlySet<string> = new Set();

describe('mapRowsToFeatureCollection', () => {
  it('draws what waterBodiesToFeatureCollection drew for the same bodies, property by property', () => {
    const standing = fc.record(
      {
        removedAt: fc.integer({ min: 1, max: 1e12 }),
        publicAccess: fc.record({
          verdict: fc.constantFrom('open' as const, 'none' as const),
          decidedAt: fc.integer({ min: 1, max: 1e12 }),
        }),
        dormant: fc.record({
          since: fc.integer({ min: 1, max: 1e12 }),
          reason: fc.constantFrom('inactive' as const, 'not_in_campaign' as const),
        }),
        reviewStatus: fc.constantFrom('pending' as const, 'approved' as const),
        dedupStatus: fc.constantFrom('clean' as const, 'suspected_duplicate' as const),
      },
      { requiredKeys: [] },
    );
    fc.assert(
      fc.property(
        fc.array(fc.tuple(standing, fc.boolean(), fc.boolean(), fc.constantFrom('', 'Mascoma')), {
          maxLength: 8,
        }),
        fc.constantFrom<OutlineLod>('coarse', 'full'),
        (specs, lod) => {
          const bodies = specs.map(([over, , , name], i) =>
            fixtureBody(`b${i}`, -72 + i / 10, { ...over, name }),
          );
          const flagged = new Set(bodies.filter((_, i) => specs[i]?.[1]).map((b) => b._id));
          const dimmed = new Set(bodies.filter((_, i) => specs[i]?.[2]).map((b) => b._id));
          const outlineOf = lookup(bodies.map((b) => [b._id, 's1', lod, b.polygon]));
          const fromRows = mapRowsToFeatureCollection(
            bodies.map((b) => rowOf(b)),
            outlineOf,
            lod,
            flagged,
            dimmed,
          );
          expect(fromRows).toEqual(waterBodiesToFeatureCollection(bodies, flagged, dimmed));
        },
      ),
    );
  });

  it('dims a dormant, a removed and a shut lake, and only those', () => {
    const bodies = [
      fixtureBody('active', -72.3),
      fixtureBody('dormant', -72.2, { dormant: { since: 1, reason: 'not_in_campaign' } }),
      fixtureBody('removed', -72.1, { removedAt: 1 }),
      fixtureBody('shut', -72, { publicAccess: { verdict: 'none', decidedAt: 1 } }),
    ];
    const rows = bodies.map((b) => rowOf(b));
    expect(rows.map((r) => r.standing)).toEqual(['active', 'dormant', 'removed', 'dormant']);
    const outlineOf = lookup(bodies.map((b) => [b._id, 's1', 'coarse', b.polygon]));
    const drawn = mapRowsToFeatureCollection(rows, outlineOf, 'coarse', NONE, NONE);
    expect(drawn.features.map((f) => [f.properties?._id, f.properties?.inactive])).toEqual([
      ['active', false],
      ['dormant', true],
      ['removed', true],
      ['shut', true],
    ]);
  });

  it('draws a body from the other level while this one loads, and not at all before either', () => {
    const coarse = square(-72, 43.6, 0.02);
    const full = square(-72, 43.6, 0.021);
    const row = rowOf(fixtureBody('a', -72));
    const geometry = (outlineOf: OutlineLookup, lod: OutlineLod) =>
      mapRowsToFeatureCollection([row], outlineOf, lod, NONE, NONE).features[0]?.geometry;
    // Zooming in: the full outline not here yet, the coarse one stands in — the body never blinks.
    expect(geometry(lookup([['a', 's1', 'coarse', coarse]]), 'full')).toBe(coarse);
    // Zooming out: the full one stands in for the coarse.
    expect(geometry(lookup([['a', 's1', 'full', full]]), 'coarse')).toBe(full);
    // Both held: the level asked for.
    const both = lookup([
      ['a', 's1', 'coarse', coarse],
      ['a', 's1', 'full', full],
    ]);
    expect(geometry(both, 'full')).toBe(full);
    expect(geometry(both, 'coarse')).toBe(coarse);
    // Neither: no feature — never a stand-in shape the outline would replace.
    expect(mapRowsToFeatureCollection([row], lookup([]), 'full', NONE, NONE).features).toEqual([]);
  });

  it('never draws an outline of another stamp: an edited shoreline is not the old one', () => {
    const row = rowOf(fixtureBody('a', -72), 's2');
    const old = lookup([['a', 's1', 'coarse', square(-72, 43.6)]]);
    expect(mapRowsToFeatureCollection([row], old, 'coarse', NONE, NONE).features).toEqual([]);
    expect(heldOutline(row, old, 'full')).toBeUndefined();
  });

  it('numbers the features it draws, so a body still loading leaves no gap', () => {
    const bodies = [fixtureBody('a', -72.2), fixtureBody('b', -72.1), fixtureBody('c', -72)];
    const outlineOf = lookup([
      ['a', 's1', 'coarse', bodies[0]?.polygon as MapOutline],
      ['c', 's1', 'coarse', bodies[2]?.polygon as MapOutline],
    ]);
    const drawn = mapRowsToFeatureCollection(
      bodies.map((b) => rowOf(b)),
      outlineOf,
      'coarse',
      NONE,
      NONE,
    );
    expect(drawn.features.map((f) => [f.id, f.properties?._id])).toEqual([
      [0, 'a'],
      [1, 'c'],
    ]);
  });
});

describe('putInsToFeatureCollection', () => {
  it('maps markers to points carrying their source', () => {
    const collection = putInsToFeatureCollection([
      { coord: { lat: 44, lng: -72 }, source: 'official' },
      { coord: { lat: 45, lng: -73 }, source: 'derived' },
    ]);
    expect(collection.features).toHaveLength(2);
    expect(collection.features[0]?.geometry).toEqual({ type: 'Point', coordinates: [-72, 44] });
    expect(collection.features[0]?.properties?.source).toBe('official');
    expect(collection.features[1]?.properties?.source).toBe('derived');
  });

  /**
   * The `osm` rung (A06d), and the name that makes a pin worth tapping rather than a dot.
   *
   * The rung is the load-bearing half: an OSM launch is neither `official` nor `derived`, so a layer
   * that only styles those two draws nothing for it — which is exactly how the 3,588 imported launches
   * were invisible on the map while the drawer described them happily.
   */
  it('carries the osm rung and its name through to the layer', () => {
    const collection = putInsToFeatureCollection([
      { coord: { lat: 44, lng: -72 }, source: 'osm', name: 'Lake Fairlee Boat Ramp' },
      { coord: { lat: 45, lng: -73 }, source: 'osm' },
    ]);
    expect(collection.features[0]?.properties?.source).toBe('osm');
    expect(collection.features[0]?.properties?.name).toBe('Lake Fairlee Boat Ramp');
    // Absent rather than empty: a blank label would render as a nameless pin with a gap under it,
    // where a missing key lets the layer fall back to whatever it says for an unnamed marker.
    expect(collection.features[1]?.properties && 'name' in collection.features[1].properties).toBe(
      false,
    );
  });

  it('is empty for no markers', () => {
    expect(putInsToFeatureCollection([]).features).toHaveLength(0);
  });
});

describe('zoomForViewport', () => {
  it('floors the fractional map zoom to the integer bucket', () => {
    expect(zoomForViewport(8.9)).toBe(8);
    expect(zoomForViewport(12)).toBe(12);
  });
});

describe('frameForCoord', () => {
  it('frames on a fix inside the pilot region', () => {
    const inVermont = { lat: 44.46, lng: -73.15 };
    expect(frameForCoord(inVermont)).toEqual({
      center: [-73.15, 44.46],
      zoom: GEOLOCATION_FRAME_ZOOM,
    });
  });

  it('returns null for a fix outside the region so the default framing stands', () => {
    expect(frameForCoord({ lat: 34.05, lng: -118.24 })).toBeNull(); // Los Angeles
  });

  it('includes the wider Northeast region (Phase 02b) — fixes the old VT-only bounds excluded', () => {
    expect(frameForCoord({ lat: 43.66, lng: -70.25 })).not.toBeNull(); // Portland, ME (E of old bounds)
    expect(frameForCoord({ lat: 42.89, lng: -78.88 })).not.toBeNull(); // Buffalo, NY (W of old bounds)
  });

  it('honors custom bounds and zoom', () => {
    const bounds: [[number, number], [number, number]] = [
      [0, 0],
      [10, 10],
    ];
    expect(frameForCoord({ lat: 5, lng: 5 }, bounds, 9)).toEqual({ center: [5, 5], zoom: 9 });
    expect(frameForCoord({ lat: 5, lng: 5 }, bounds, 9)?.zoom).toBe(9);
  });

  it('treats the region edge as inside', () => {
    const [[minLng, minLat]] = NORTHEAST_REGION_BOUNDS;
    expect(frameForCoord({ lat: minLat, lng: minLng })).not.toBeNull();
  });
});

describe('boundsToViewport', () => {
  it('maps MapLibre bounds accessors to a { minLat, … } bbox', () => {
    const bounds = {
      getWest: () => -73.3,
      getSouth: () => 44.4,
      getEast: () => -73.1,
      getNorth: () => 44.6,
    };
    expect(boundsToViewport(bounds)).toEqual({
      minLng: -73.3,
      minLat: 44.4,
      maxLng: -73.1,
      maxLat: 44.6,
    });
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
    const collection = subAreasToFeatureCollection(subAreas);
    expect(collection.features).toHaveLength(2);
    expect(collection.features[0]?.geometry.type).toBe('Polygon');
    expect(collection.features[0]?.properties?.label).toBeUndefined();
    // The label rides its own point rather than the polygon, because MapLibre would otherwise place
    // it at the pole of inaccessibility — which for a crescent bay can land past a headland. The
    // stored centroid is a guaranteed-on-water representative point (D48).
    expect(collection.features[1]?.geometry).toEqual({ type: 'Point', coordinates: [-73.1, 44.3] });
    expect(collection.features[1]?.properties?.label).toBe(true);
  });

  it('carries the parent id, so a tap resolves to the lake rather than the bay', () => {
    const collection = subAreasToFeatureCollection(subAreas);
    for (const feature of collection.features) {
      expect(feature.properties?.waterBodyId).toBe('body_1');
      expect(feature.properties?.name).toBe('Malletts Bay');
    }
  });

  it('is empty for no sub-areas — the case for all but a handful of lakes', () => {
    expect(subAreasToFeatureCollection([]).features).toEqual([]);
  });
});

describe('landmarkLabelLayer (D202)', () => {
  it.each(['white', 'dark'] as const)('is a valid MapLibre layer in the %s palette', (flavor) => {
    const errors = validateStyleMin({
      version: 8,
      glyphs: 'https://example.com/{fontstack}/{range}.pbf',
      sources: {
        [LANDMARK_SOURCE_ID]: {
          type: 'geojson',
          data: { type: 'FeatureCollection', features: [] },
        },
      },
      layers: [landmarkLabelLayer(SUB_AREA_PALETTE[flavor])],
    } as never);
    expect(errors.map((e) => e.message)).toEqual([]);
  });

  it('holds each name back until its own zoom, and places the more prominent first', () => {
    const layer = landmarkLabelLayer(SUB_AREA_PALETTE.white) as {
      filter?: unknown;
      layout?: Record<string, unknown>;
    };
    expect(layer.filter).toEqual(['<=', ['get', 'minZoom'], ['zoom']]);
    expect(layer.layout?.['symbol-sort-key']).toEqual(['get', 'sortKey']);
    expect(layer.layout?.['text-allow-overlap']).toBe(false);
  });
});
