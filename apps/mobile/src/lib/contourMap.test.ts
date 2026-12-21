import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TRACK_MARKS_BOTTOM_LAYER_ID, trackMarkLevels } from '@skating/core';
import { hexToRgb, hueDistance } from '@skating/design';
import { describe, expect, it } from 'vitest';
import { CONTOUR_PALETTE, PHONE_UNDERLAY_BEFORE_LAYER_ID } from './contourMap';
import { HAZARD_PALETTE } from './hazardMap';

/**
 * Mobile's contour palette. The layer transforms are tested in `@skating/core`
 * (`contourLayer.test.ts`) and the hue math in `@skating/design` (`hue.test.ts`); what is mobile-specific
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

/**
 * The z-order, which is a string convention between two files and fails silently.
 *
 * D82 puts hazards above contours: contours are decoration, hazards are the product, and if the two
 * ever compete for legibility the contour is the one that loses. The map expresses that with
 * `beforeId` on a layer it renders unconditionally — so if that layer is ever renamed, the contour
 * layer lands wherever the native renderer puts it, over every hazard, and nothing says so.
 */
describe('the layer contours and imagery are inserted beneath', () => {
  const source = (file: string) =>
    readFileSync(join(import.meta.dirname, '..', 'components', file), 'utf8');

  it('is the tracks’ first marks layer, which MapView renders unconditionally', () => {
    expect(PHONE_UNDERLAY_BEFORE_LAYER_ID).toBe(TRACK_MARKS_BOTTOM_LAYER_ID);
    // MapView mounts one layer per lattice in `trackMarkLevels()` order, the first lowest.
    expect(trackMarkLevels()[0]?.id).toBe(TRACK_MARKS_BOTTOM_LAYER_ID);
    expect(source('MapView.tsx')).toContain('trackMarkLevels().map(');
  });

  it('puts the marks under the shore line, which MapView renders before them (D486)', () => {
    const mapView = source('MapView.tsx');
    const outline = mapView.indexOf('id="water-outline"');
    const marks = mapView.indexOf('<GeoJSONSource id="tracks"');
    expect(outline).toBeGreaterThan(-1);
    expect(marks).toBeGreaterThan(outline);
    expect(mapView.slice(marks, marks + 400)).toContain('beforeId="water-outline"');
  });

  it('anchors the contours and every freeze-up layer beneath the marks, never over them', () => {
    expect(source('MapView.tsx')).toContain('beforeId={PHONE_UNDERLAY_BEFORE_LAYER_ID}');
    const frames = source('FreezeUpFrames.tsx');
    expect(frames.match(/beforeId=\{PHONE_UNDERLAY_BEFORE_LAYER_ID\}/g)).toHaveLength(2);
    expect(frames).not.toMatch(/beforeId=\{(?!PHONE_UNDERLAY_BEFORE_LAYER_ID)/);
    expect(source('MapView.tsx')).not.toContain('CONTOUR_BEFORE_LAYER_ID');
  });
});

/**
 * What triggers the read that reveals the layer — web's bug, guarded here because this half has the
 * same shape.
 *
 * The layer mounts at `line-opacity: 0` and fades only once its own lines can be read back off the
 * tile, so the trigger *is* the feature: get it wrong and every surveyed lake draws perfectly and
 * invisibly, with no credit row and no error. Web proved that one "everything has settled" callback
 * is not enough — it fires before the contour tiles are fetched and is not guaranteed to come round
 * again. So the settled callback keeps the ramp growing and a per-frame probe covers the reveal,
 * mounted only while the read has not yet succeeded.
 */
describe('the events the contour read is wired to', () => {
  const mapView = () =>
    readFileSync(join(import.meta.dirname, '..', 'components', 'MapView.tsx'), 'utf8');

  it('reads on the settled callback, for the ramp', () => {
    expect(mapView()).toContain('onDidFinishRenderingMapFully={() => void readDrawnContours()}');
  });

  it('also probes per frame until the first read lands, for the reveal', () => {
    expect(mapView()).toContain('onDidFinishRenderingFrame: () => void readDrawnContours()');
  });

  it('unmounts that probe once the contours are revealed, so it is not a per-frame bridge call', () => {
    expect(mapView()).toContain('contoursMounted && !contoursRevealed');
  });
});
