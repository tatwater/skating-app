import { expression, validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import {
  CONTOUR_MIN_ZOOM,
  contourWidthExpression,
  DEPTH_BAND_EDGES_FT,
  TRACK_LAYER,
  withAccessDim,
} from '@skating/core';
import { describe, expect, it } from 'vitest';
import { CONTOUR_LAYER_ID, CONTOUR_SOURCE_ID } from '@/lib/contourMap';
import { BANDS_LAYER_ID, BANDS_SOURCE_LAYER } from '@/lib/depthBands';
import {
  addSkaterLayers,
  LAYER_GROUPS,
  MATCH_NONE,
  matchId,
  skaterLayers,
  skaterSources,
  TRACK_MARK_LAYERS,
  waterFillColor,
  waterFillOpacity,
} from './mapLayers';
import {
  bandFillColor,
  contourColorByBand,
  contourWidthByBand,
  mapMarkVars,
  mapPalette,
  shoreOpacityByZoom,
} from './mapPalette';
import { SPEC_LAYERS } from './mapSpec';

const ARCHIVE = 'https://example.test/bathymetry.pmtiles';

describe('the skater style', () => {
  for (const flavor of ['dark', 'white'] as const) {
    it(`validates in the ${flavor} flavor — an invalid layer never draws, and never says so`, () => {
      const palette = mapPalette(flavor);
      const errors = validateStyleMin({
        version: 8,
        glyphs: 'https://example.test/{fontstack}/{range}.pbf',
        sources: skaterSources(ARCHIVE),
        layers: skaterLayers(palette, true),
      } as never);
      expect(errors).toEqual([]);
    });
  }

  it('leaves the contours out when the deployment has no archive', () => {
    expect(skaterSources('')).not.toHaveProperty(CONTOUR_SOURCE_ID);
    expect(skaterLayers(mapPalette('dark'), false).map((l) => l.id)).not.toContain(
      CONTOUR_LAYER_ID,
    );
  });

  it('draws the band fills from the contour archive, on its second layer, or not at all', () => {
    // One archive, two layers (BANDS.md): no extra source, and no archive means neither layer.
    expect(Object.keys(skaterSources(ARCHIVE)).filter((id) => id.startsWith('bathymetry'))).toEqual(
      [CONTOUR_SOURCE_ID],
    );
    expect(skaterLayers(mapPalette('white'), false).map((l) => l.id)).not.toContain(BANDS_LAYER_ID);
  });

  it('lays the band fills on the water, under the contour lines', () => {
    const ids = skaterLayers(mapPalette('dark'), true).map((l) => l.id);
    expect(ids.slice(0, 3)).toEqual(['water-fill', BANDS_LAYER_ID, CONTOUR_LAYER_ID]);
  });

  it('starts the band fills hidden, scoped to no lake, and sorted deeper-over-shallower', () => {
    const layer = skaterLayers(mapPalette('dark'), true).find((l) => l.id === BANDS_LAYER_ID) as {
      source: string;
      'source-layer': string;
      minzoom: number;
      filter: unknown;
      layout: Record<string, unknown>;
      paint: Record<string, unknown>;
    };
    expect(layer.source).toBe(CONTOUR_SOURCE_ID);
    expect(layer['source-layer']).toBe(BANDS_SOURCE_LAYER);
    // From the archive's own floor, as the lines are: Lake Champlain opens just above it (D790).
    expect(layer.minzoom).toBe(6);
    const lines = skaterLayers(mapPalette('dark'), true).find((l) => l.id === CONTOUR_LAYER_ID);
    expect((lines as { minzoom?: number }).minzoom).toBe(CONTOUR_MIN_ZOOM);
    expect(layer.filter).toEqual(['==', ['literal', true], ['literal', false]]);
    expect(layer.layout).toMatchObject({
      visibility: 'none',
      'fill-sort-key': ['to-number', ['get', 'bandIndex'], 0],
    });
    expect(layer.paint['fill-opacity']).toBe(0);
  });

  it('draws the hazard footprints over the depth, the names and the tracks (D82)', () => {
    const ids = skaterLayers(mapPalette('dark'), true).map((l) => l.id);
    const at = (id: string) => ids.indexOf(id);
    for (const under of [
      BANDS_LAYER_ID,
      CONTOUR_LAYER_ID,
      'sub-area-label',
      'landmark-label',
      ...TRACK_MARK_LAYERS,
      'overlay-track',
    ]) {
      expect(at(under)).toBeLessThan(at('hazard-fill'));
    }
    // The community tracks' marks lie on the water, under its shore line and every name (D488).
    expect(TRACK_MARK_LAYERS).toHaveLength(2 * TRACK_LAYER.latticeStepsMeters.length);
    for (const marks of TRACK_MARK_LAYERS) {
      for (const over of ['water-outline', 'sub-area-label', 'landmark-label', 'overlay-track']) {
        expect(at(marks)).toBeLessThan(at(over));
      }
      expect(at(marks)).toBeGreaterThan(at(CONTOUR_LAYER_ID));
    }
    expect(at('water-fill')).toBe(0);
  });

  it('keeps the ids the contour helpers name', () => {
    const ids = skaterLayers(mapPalette('dark'), true).map((l) => l.id);
    for (const id of [
      'water-fill',
      'sub-area-outline',
      'sub-area-label',
      'hazard-fill',
      'hazard-outline-provisional',
      'hazard-outline-confirmed',
    ]) {
      expect(ids).toContain(id);
    }
  });

  it('maps every spec layer to layers that exist, and nothing to the hazards', () => {
    const ids = new Set(skaterLayers(mapPalette('dark'), true).map((l) => l.id));
    for (const layer of SPEC_LAYERS)
      for (const id of LAYER_GROUPS[layer]) expect(ids.has(id)).toBe(true);
    const grouped = Object.values(LAYER_GROUPS).flat();
    expect(grouped.some((id) => id.startsWith('hazard'))).toBe(false);
  });

  it('adds every source, then every layer', () => {
    const calls: string[] = [];
    addSkaterLayers(
      {
        addSource: (id) => calls.push(`source:${id}`),
        addLayer: (layer) => calls.push(`layer:${layer.id}`),
      },
      mapPalette('dark'),
      '',
    );
    const firstLayer = calls.findIndex((c) => c.startsWith('layer:'));
    expect(calls.slice(firstLayer).every((c) => c.startsWith('layer:'))).toBe(true);
    expect(calls).toContain('source:water');
    expect(calls).not.toContain(`layer:${BANDS_LAYER_ID}`);
  });

  it('adds the band layer with the contours when the deployment has an archive', () => {
    const calls: string[] = [];
    addSkaterLayers(
      {
        addSource: (id) => calls.push(`source:${id}`),
        addLayer: (layer) => calls.push(`layer:${layer.id}`),
      },
      mapPalette('dark'),
      ARCHIVE,
    );
    expect(calls.filter((c) => c.startsWith('source:bathymetry'))).toEqual([
      `source:${CONTOUR_SOURCE_ID}`,
    ]);
    expect(calls.indexOf(`layer:${BANDS_LAYER_ID}`)).toBeLessThan(
      calls.indexOf(`layer:${CONTOUR_LAYER_ID}`),
    );
  });
});

describe('filters and paint', () => {
  it('matches one id, or none', () => {
    expect(matchId('a')).toEqual(['==', ['get', '_id'], 'a']);
    expect(matchId('s', 'waterBodyId')).toEqual(['==', ['get', 'waterBodyId'], 's']);
    expect(matchId(null)).toBe(MATCH_NONE);
  });

  it('fills an inactive body gray and the focused lake with the shallow band under its contours', () => {
    const p = mapPalette('dark');
    expect(waterFillColor(p, 'm')).toEqual([
      'case',
      ['==', ['get', 'inactive'], true],
      p.inactive.fill,
      ['==', ['get', '_id'], 'm'],
      p.depth.fills[0],
      p.water.fill,
    ]);
    // The water is the depth ramp's own value, opaque; only the inactive gray is a wash, and it
    // carries its own alpha — so the layer's opacity stays 1 either way.
    expect(JSON.stringify(waterFillOpacity())).toContain('""');
    expect(p.water.fill).toBe(p.depth.fills[0]);
    expect(p.water.fill).toMatch(/^#[0-9a-f]{6}$/);
    // The inactive gray is opaque too, and a different color from band 0 — the basemap paints its
    // own water under ours, so a translucent gray over a matching blue stayed blue (#102).
    expect(p.inactive.fill).toMatch(/^#[0-9a-f]{6}$/);
    expect(p.inactive.fill).not.toBe(p.water.fill);
  });

  it('stands the fill down for the lake under a satellite picture, and only that lake (D81)', () => {
    const [, base] = waterFillOpacity('m') as [string, unknown[]];
    expect(base).toEqual(['case', ['==', ['get', '_id'], 'm'], 0, 1]);
    const [, none] = waterFillOpacity() as [string, unknown[]];
    expect(none).toEqual(['case', ['==', ['get', '_id'], ''], 0, 1]);
  });

  it('softens the shore by zoom, under the access dim', () => {
    const outline = skaterLayers(mapPalette('dark'), true).find(
      (l) => l.id === 'water-outline',
    ) as {
      paint: Record<string, unknown>;
    };
    expect(outline.paint['line-opacity']).toEqual(shoreOpacityByZoom(withAccessDim));
    expect(JSON.stringify(outline.paint['line-opacity'])).toContain('"zoom"');
  });
});

describe('mapPalette, as the layers read it', () => {
  it('sets the label shadow from the field, stronger on light', () => {
    expect(mapMarkVars('dark')).toMatchObject({ '--map-ground': '#0f1114' });
    expect(String((mapMarkVars('white') as Record<string, string>)['--lab-sh'])).toContain('95%');
  });

  it('resolves seven bands of fill, line and index from the tokens', () => {
    for (const flavor of ['dark', 'white'] as const) {
      const { depth } = mapPalette(flavor);
      for (const ramp of [depth.fills, depth.lines, depth.indexes]) {
        expect(ramp).toHaveLength(7);
        for (const color of ramp) expect(color).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
    expect(mapPalette('dark').depth.fills[0]).toBe('#294157');
  });
});

describe('depth bands', () => {
  it('steps the contour color by band, with index lines on multiples of 25 ft', () => {
    const p = mapPalette('dark');
    const expr = contourColorByBand(p.depth) as unknown[];
    expect(expr[0]).toBe('case');
    expect(JSON.stringify(expr)).toContain(p.depth.indexes[6] as string);
  });

  const widthBy = (made: unknown[]) => {
    const compiled = expression.createExpression(made, {
      type: 'number',
      'property-type': 'data-driven',
      expression: { interpolated: true, parameters: ['zoom', 'feature'] },
    } as never);
    if (compiled.result !== 'success') throw new Error('expression did not compile');
    return (zoom: number, depthFt: number) =>
      compiled.value.evaluate({ zoom }, {
        type: 'LineString',
        properties: { depthFt },
        geometry: [],
      } as never);
  };

  it.each([
    ['this map', contourWidthByBand()],
    ['the phone app', contourWidthExpression()],
  ])('brings a big lake’s lines in by the step on %s: 100s, then 50s, then all', (_, made) => {
    const width = widthBy(made);
    const drawn = (zoom: number) => [20, 25, 50, 75, 100, 300].filter((d) => width(zoom, d) > 0);
    expect(drawn(6.2)).toEqual([100, 300]);
    expect(drawn(7)).toEqual([100, 300]);
    expect(drawn(7.5)).toEqual([50, 100, 300]);
    expect(drawn(8)).toEqual([50, 100, 300]);
    expect(drawn(8.5)).toEqual([20, 25, 50, 75, 100, 300]);
    expect(width(7.5, 50)).toBeLessThan(width(7.5, 100));
  });

  it('thins the lines as they close up on the way out, and never an index line to a plain one', () => {
    const width = widthBy(contourWidthByBand());
    // The mock's weights from zoom 11 in.
    for (const zoom of [11, 12, 16]) {
      expect(width(zoom, 50)).toBe(1.2);
      expect(width(zoom, 40)).toBe(0.8);
    }
    for (const depth of [40, 50]) {
      expect(width(9, depth)).toBeLessThan(width(10, depth));
      expect(width(10, depth)).toBeLessThan(width(11, depth));
    }
    for (const zoom of [9, 10]) expect(width(zoom, 50)).toBeGreaterThan(width(zoom, 40));
  });

  it('fills each band polygon with its own band’s token fill, keyed on the tile’s index', () => {
    for (const flavor of ['dark', 'white'] as const) {
      const p = mapPalette(flavor);
      const expr = bandFillColor(p.depth);
      expect(expr.slice(0, 3)).toEqual([
        'step',
        ['to-number', ['get', 'bandIndex'], 0],
        p.depth.fills[0],
      ]);
      // One stop per band past the first, on the same ramp the legend's swatches show.
      expect(expr.slice(3)).toEqual(p.depth.fills.slice(1).flatMap((c, i) => [i + 1, c]));
      expect(expr).toHaveLength(3 + 2 * (DEPTH_BAND_EDGES_FT.length - 1));
    }
  });
});
