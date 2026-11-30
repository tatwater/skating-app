import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hexToRgb, hueDistance } from '@skating/design';
import { describe, expect, it, vi } from 'vitest';
import {
  CONTOUR_PALETTE,
  CONTOUR_SOURCE_ID,
  CONTOUR_SOURCE_LAYER,
  contourAttribution,
  contourCreditOf,
  contourSourceProps,
  onContourData,
} from './contourMap';
import { HAZARD_PALETTE } from './hazardMap';

/**
 * Web's contour palette. The layer transforms are tested in `@skating/core`
 * (`contourLayer.test.ts`) and the hue math in `@skating/design` (`hue.test.ts`); what is web-specific
 * — and the only reason this file exists on both clients — is that *these* tokens still satisfy D82
 * against *this* app's hazard palette.
 */
describe('CONTOUR_PALETTE', () => {
  const themes = ['white', 'dark'] as const;

  it('is defined for both themes', () => {
    for (const theme of themes) {
      expect(CONTOUR_PALETTE[theme].shallow).toMatch(/^#[0-9a-f]{6}$/i);
      expect(CONTOUR_PALETTE[theme].deep).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('varies only in lightness — one hue, never a multi-hue severity ramp', () => {
    // D82's one styling rule with real weight. A green→yellow→red depth scale would be far more
    // legible, and that is exactly the problem: the most readable version of this layer is the one
    // that most looks like a severity scale, which reintroduces through color the claim we declined
    // to make in words.
    for (const theme of themes) {
      const { shallow, deep } = CONTOUR_PALETTE[theme];
      expect(hueDistance(shallow, deep)).toBeLessThan(40);
    }
  });

  it('cannot be mistaken for any hazard color', () => {
    // The hazard palette is danger/warning/success — red, amber, green. A contour must not land on
    // that scale at either end of its ramp, in either theme.
    for (const theme of themes) {
      const contour = CONTOUR_PALETTE[theme];
      const hazards = HAZARD_PALETTE[theme];
      for (const line of [contour.shallow, contour.deep]) {
        for (const role of ['danger', 'healing', 'passage'] as const) {
          expect(hueDistance(line, hazards[role])).toBeGreaterThan(45);
        }
      }
    }
  });

  it('flips ramp direction with the basemap, so the deepest line is always the prominent one', () => {
    // Lightness encodes PROMINENCE, not depth, and the basemap decides which way that runs. A dark
    // line is prominent on a pale basemap and invisible on a dark one; a layer that ignores this
    // disappears in one of the two themes.
    const light = (hex: string) => hexToRgb(hex).reduce((a, b) => a + b, 0);
    expect(light(CONTOUR_PALETTE.white.deep)).toBeLessThan(light(CONTOUR_PALETTE.white.shallow));
    expect(light(CONTOUR_PALETTE.dark.deep)).toBeGreaterThan(light(CONTOUR_PALETTE.dark.shallow));
  });
});

describe('contourAttribution', () => {
  it('is nothing while no contours are drawn', () => {
    expect(contourAttribution(null)).toBeNull();
    expect(contourAttribution('  ')).toBeNull();
  });

  it('stands alone in the map’s credits: trimmed, its first letter capitalized', () => {
    expect(contourAttribution(' 5 ft contours, surveyed by NH GRANIT. ')).toBe(
      '5 ft contours, surveyed by NH GRANIT.',
    );
    expect(contourAttribution('depth contours, interpolated by us from published soundings.')).toBe(
      'Depth contours, interpolated by us from published soundings.',
    );
  });
});

/**
 * What triggers the read that reveals the layer — the bug that shipped and had to be rendered to be
 * found.
 *
 * The contour layer mounts at `line-opacity: 0` and fades only once its own lines can be read back
 * off the tile, so **the trigger is the whole feature**: get it wrong and every surveyed lake draws
 * perfectly and invisibly, with no credit row and no error in any console.
 *
 * `idle` is the intuitive choice and it is wrong. It reads correctly — *"all requested tiles have
 * loaded, no transitions in flight"* — but a source added *after* the map's `load` leaves MapLibre in
 * a state where `idle` is simply never emitted again, verified against a real archive in a real
 * browser. The only read that ever ran was the synchronous one at mount, before a single tile
 * existed. `sourcedata` for this source fires on every tile that arrives, which is both the reveal
 * and the pan-keeps-the-ramp-honest case `idle` was chosen for.
 */
describe('the event the contour read is wired to', () => {
  const source = (...path: string[]) => readFileSync(join(import.meta.dirname, ...path), 'utf8');
  const shared = () => source('contourMap.ts');
  // Both maps that draw the lines: the skater map, and the console's Bathy layer.
  const readers = () => [
    source('..', 'components', 'skater', 'map', 'SkaterMapCanvas.tsx'),
    source('..', 'components', 'admin', 'body', 'map', 'bathyContours.ts'),
  ];

  it("subscribes to 'sourcedata'", () => {
    expect(shared()).toContain("map.on('sourcedata', onData)");
    for (const reader of readers()) expect(reader).toContain('onContourData(map, read)');
  });

  it("never goes back to 'idle', which does not arrive for a post-load source", () => {
    for (const file of [shared(), ...readers()]) expect(file).not.toContain("on('idle'");
  });
});

/** A map as the contour helpers use it: listeners by event, and the features its tiles hold. */
function contourHost(features: Record<string, unknown>[]) {
  const listeners = new Set<(e: { sourceId?: string; tile?: unknown }) => void>();
  const asked: unknown[] = [];
  const map = {
    on: (_: 'sourcedata', fn: (e: { sourceId?: string }) => void) => listeners.add(fn),
    off: (_: 'sourcedata', fn: (e: { sourceId?: string }) => void) => listeners.delete(fn),
    querySourceFeatures: (id: string, options: unknown) => {
      asked.push([id, options]);
      return features.map((properties) => ({ properties }));
    },
  };
  return {
    map: map as unknown as Parameters<typeof onContourData>[0],
    listeners,
    asked,
    fire: (e: { sourceId?: string; tile?: unknown }) => {
      for (const fn of listeners) fn(e);
    },
  };
}

describe('onContourData', () => {
  it('reads at once, then on every event of the contour archive’s — and no other source’s', () => {
    const host = contourHost([]);
    const read = vi.fn();
    const stop = onContourData(host.map, read);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenLastCalledWith();
    host.fire({ sourceId: 'roads' });
    expect(read).toHaveBeenCalledTimes(1);
    const tile = { sourceId: CONTOUR_SOURCE_ID, tile: {} };
    host.fire(tile);
    expect(read).toHaveBeenLastCalledWith(tile);
    stop();
    expect(host.listeners.size).toBe(0);
  });
});

describe('contourSourceProps', () => {
  it('asks the contour archive for one layer’s features through the filter, and hands back their properties', () => {
    const host = contourHost([{ bodyId: 'w1', depthFt: 10 }]);
    const filter = ['==', ['get', 'bodyId'], 'w1'];
    expect(contourSourceProps(host.map, CONTOUR_SOURCE_LAYER, filter)).toEqual([
      { bodyId: 'w1', depthFt: 10 },
    ]);
    expect(host.asked).toEqual([
      [CONTOUR_SOURCE_ID, { sourceLayer: CONTOUR_SOURCE_LAYER, filter }],
    ]);
  });
});

describe('contourCreditOf', () => {
  it('is the lines’ credit, or nothing when they carry none', () => {
    expect(
      contourCreditOf([{ agency: 'NH GRANIT', lane: 'surveyed', intervalFt: 5, depthFt: 5 }]),
    ).toBe(
      '5 ft contours, surveyed by NH Department of Environmental Services · NH Fish and Game (NH GRANIT).',
    );
    expect(contourCreditOf([])).toBeNull();
    expect(contourCreditOf([{ depthFt: 5 }])).toBeNull();
  });
});
