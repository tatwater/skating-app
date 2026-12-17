import { describe, expect, it } from 'vitest';
import { CONTOUR_LAYER_ID } from '@/lib/contourMap';
import {
  adminToken,
  bodyMapPalette,
  LINE_STYLES,
  LIT_STYLE,
  OUTLINE_STYLES,
  tokenVar,
} from './bodyMapPalette';
import {
  bandOf,
  contourAnchor,
  DOT_SOURCE,
  glLayerIds,
  glLayers,
  LINE_SOURCE,
  MAP_BANDS,
  OUTLINE_SOURCE,
  rasterAnchor,
} from './glLayers';
import { BODY_MAP_LAYERS } from './mapDescriptors';

describe('glLayers', () => {
  const ids = glLayerIds();

  it('draws the hazards’ dot fields over the fills and under every line, each dot at its own strength', () => {
    const dots = ids.indexOf('body-console-field-dots');
    expect(dots).toBeGreaterThan(ids.indexOf('body-console-fill-body'));
    expect(dots).toBeLessThan(ids.indexOf('body-console-outline-bay'));
    const layer = glLayers(bodyMapPalette('dark')).find((l) => l.id === 'body-console-field-dots');
    expect(layer).toMatchObject({ type: 'circle', source: DOT_SOURCE });
    expect((layer as { paint: Record<string, unknown> }).paint['circle-opacity']).toEqual([
      'get',
      'opacity',
    ]);
  });

  it('draws the approach as a dashed line, and leaves the dimension line to the pixels', () => {
    expect(ids).toContain('body-console-line-approach');
    expect(ids).not.toContain('body-console-line-dimension');
    expect(LINE_STYLES.approach.dash).not.toBeNull();
  });

  it('draws fills first, bays under the shore, and the lit item last', () => {
    expect(ids[0]).toBe('body-console-fill-footprint');
    expect(ids[1]).toBe('body-console-fill-body');
    expect(ids.indexOf('body-console-outline-bay')).toBeLessThan(
      ids.indexOf('body-console-outline-body'),
    );
    expect(ids.slice(-3)).toEqual([
      'body-console-lit-fill',
      'body-console-lit-outline',
      'body-console-lit-line',
    ]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('reads only its three sources', () => {
    for (const l of glLayers(null)) {
      expect([OUTLINE_SOURCE, LINE_SOURCE, DOT_SOURCE]).toContain((l as { source: string }).source);
    }
  });

  it('paints from the admin tokens, and the two modes differ', () => {
    const dark = glLayers(bodyMapPalette('dark'));
    const light = glLayers(bodyMapPalette('light'));
    const shore = (ls: typeof dark) =>
      (ls.find((l) => l.id === 'body-console-outline-body') as { paint: Record<string, unknown> })
        .paint;
    expect(shore(dark)['line-color']).toBe(adminToken('dark', 'fg1'));
    expect(shore(light)['line-color']).toBe(adminToken('light', 'fg1'));
    expect(shore(dark)['line-color']).not.toBe(shore(light)['line-color']);
    const bay = dark.find((l) => l.id === 'body-console-outline-bay') as {
      paint: Record<string, unknown>;
    };
    expect(bay.paint['line-dasharray']).toEqual([2, 3]);
  });
});

describe('the palette', () => {
  it('keeps color rationed: nothing on the map paints in ice, amber or red but a hazard', () => {
    // A hazard's area is the hazard red, as its field dots are: the map's one use of it.
    const { hazardArea, ...rest } = OUTLINE_STYLES;
    expect(hazardArea.fill).toBe('bad-wash');
    const specs = [...Object.values(rest), ...Object.values(LINE_STYLES), LIT_STYLE];
    for (const s of specs) {
      for (const t of [s.line, s.fill]) {
        if (t === null) continue;
        expect(t).not.toMatch(/^(acc|warn|bad|star)/);
      }
    }
  });

  it('names real tokens in both modes', () => {
    for (const mode of ['dark', 'light'] as const) {
      const p = bodyMapPalette(mode);
      for (const s of [...Object.values(p.outline), ...Object.values(p.line), p.lit]) {
        expect(s.line).toMatch(/^(#|rgba)/);
      }
    }
    expect(tokenVar('fg1')).toBe('var(--fg1)');
  });
});

describe('the rack', () => {
  it('holds every layer the map draws, in the rack’s order', () => {
    expect(BODY_MAP_LAYERS).toHaveLength(10);
  });
});

describe('the layer contract — one order for the frame and every tab’s scene', () => {
  const ids = glLayerIds();
  const at = (id: string) => ids.indexOf(id);
  const band = (b: string) => MAP_BANDS.indexOf(b as never);

  it('adds every layer in its band’s place, bands in MAP_BANDS order, nothing outside a band', () => {
    // The band each layer must be in, read from what it is — never from `bandLayers`, which both
    // `glLayers` and `bandOf` are built from, so checking one against the other could never fail.
    const kindOf = (id: string): string | null =>
      id.startsWith('body-console-fill-')
        ? 'fills'
        : id === 'body-console-field-dots'
          ? 'fields'
          : id.startsWith('body-console-outline-')
            ? 'outlines'
            : id.startsWith('body-console-line-')
              ? 'lines'
              : id.startsWith('body-console-lit-')
                ? 'lit'
                : null;
    const kinds = ids.map(kindOf);
    expect(kinds.every((k) => k !== null)).toBe(true);
    expect(ids.map((id) => bandOf(id))).toEqual(kinds);
    for (let i = 1; i < kinds.length; i++) {
      expect(band(kinds[i] as string)).toBeGreaterThanOrEqual(band(kinds[i - 1] as string));
    }
    expect(bandOf('roads_minor')).toBeNull();
  });

  it('a pass (raster) lands over the body’s fill and under the fields, the shore and every line', () => {
    // As the map holds the console's layers: the pass is inserted before the first layer above it.
    const anchor = rasterAnchor(ids);
    expect(anchor).toBe('body-console-field-dots');
    expect(at(anchor as string)).toBeGreaterThan(at('body-console-fill-body'));
    expect(at(anchor as string)).toBeLessThanOrEqual(at('body-console-outline-body'));
    expect(at(anchor as string)).toBeLessThan(at('body-console-line-approach'));
    // Before the console's layers are in, no anchor of its own: the reveal's fallback stands.
    expect(rasterAnchor(['water', 'roads_minor'])).toBeUndefined();
    // Without the fields layer (a map mid-build), the next band's first layer still holds the line.
    expect(rasterAnchor(ids.filter((id) => id !== 'body-console-field-dots'))).toBe(
      'body-console-outline-bay',
    );
  });

  it('the Bathy contours, added while on, land over the fills and any pass and under the fields', () => {
    expect(bandOf(CONTOUR_LAYER_ID)).toBe('contours');
    expect(band('contours')).toBeGreaterThan(band('raster'));
    expect(band('contours')).toBeLessThan(band('fields'));
    // Not one of the layers added at load: only while the switch is on.
    expect(ids).not.toContain(CONTOUR_LAYER_ID);
    expect(contourAnchor(ids)).toBe('body-console-field-dots');
    expect(contourAnchor(['water', 'roads_minor'])).toBeUndefined();
    // Over a pass whichever came first: the contours added, a pass goes under them…
    const withContours = [...ids.slice(0, at('body-console-field-dots')), CONTOUR_LAYER_ID];
    expect(rasterAnchor([...withContours, ...ids.slice(at('body-console-field-dots'))])).toBe(
      CONTOUR_LAYER_ID,
    );
    // …and a pass already up, the contours go over it, before the fields.
    const withPass = [...ids.slice(0, at('body-console-field-dots')), 'freeze-up-a'];
    expect(contourAnchor([...withPass, ...ids.slice(at('body-console-field-dots'))])).toBe(
      'body-console-field-dots',
    );
  });

  it.each([
    ['a hazard field', 'body-console-field-dots'],
    ['a footprint’s outline', 'body-console-outline-footprint'],
    ['a dimmed neighbor’s outline', 'body-console-outline-neighbor'],
    ['a bay’s outline', 'body-console-outline-bay'],
    ['the shore', 'body-console-outline-body'],
    ['an approach line', 'body-console-line-approach'],
    ['a town line', 'body-console-line-townLine'],
  ])('%s lands over the body’s opaque fill', (_kind, id) => {
    expect(at(id)).toBeGreaterThan(at('body-console-fill-body'));
    expect(at(id)).toBeGreaterThan(at('body-console-fill-footprint'));
  });

  it('fills every style with a fill, a hazard’s area over the water and under the pins’ lines', () => {
    expect(ids.filter((id) => id.startsWith('body-console-fill-'))).toEqual([
      'body-console-fill-footprint',
      'body-console-fill-body',
      'body-console-fill-hazardArea',
    ]);
    expect(at('body-console-outline-pin')).toBeGreaterThan(at('body-console-fill-hazardArea'));
    expect(at('body-console-outline-pinFolded')).toBeLessThan(at('body-console-outline-pin'));
  });

  it('a footprint’s fill shares the fills band, under every line and field', () => {
    expect(bandOf('body-console-fill-footprint')).toBe('fills');
    expect(at('body-console-fill-footprint')).toBeLessThan(at('body-console-field-dots'));
  });

  it('the lit item is over every other GL layer; points and labels are the DOM’s, over the canvas', () => {
    expect(ids.slice(-3).every((id) => bandOf(id) === 'lit')).toBe(true);
    expect(MAP_BANDS.at(-1)).toBe('marks');
  });

  it('paints the body’s fill opaque — which is why a pass must sit above it, never under', () => {
    const fill = glLayers(bodyMapPalette('dark')).find(
      (l) => l.id === 'body-console-fill-body',
    ) as {
      paint: Record<string, unknown>;
    };
    expect(fill.paint['fill-color']).toBeDefined();
    expect(fill.paint['fill-opacity']).toBeUndefined();
  });
});
