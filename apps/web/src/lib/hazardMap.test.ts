import { createExpression } from '@maplibre/maplibre-gl-style-spec';
import {
  hazardColorExpression,
  hazardsToFeatureCollection,
  type MappableHazard,
} from '@skating/core';
import { describe, expect, it } from 'vitest';
import { HAZARD_PALETTE } from './hazardMap';

/**
 * The layer transforms themselves are tested in `@skating/core` (`hazardLayer.test.ts`), shared with
 * mobile. What's web-specific — and worth pinning here — is that the design tokens still resolve to a
 * usable, legible palette in both themes.
 */
const COLOR = { type: 'color' } as unknown as Parameters<typeof createExpression>[1];

describe('hazardColorExpression', () => {
  // Order matters: a passage marker is checked first, so `ridge_crossing` can never fall through to
  // the danger color — "⚠" on a way *across* a ridge would be actively wrong (research §4).
  // One somebody has since called dicey or closed takes the caution's color, on the phone as here.
  it('colors each kind by what was last said of it, as the map reads the expression', () => {
    const palette = HAZARD_PALETTE.white;
    const parsed = createExpression(hazardColorExpression(palette), COLOR);
    if (parsed.result !== 'success') throw new Error('the map would refuse this color');
    const colorOf = (over: Partial<MappableHazard>) => {
      const [feature] = hazardsToFeatureCollection([
        {
          _id: 'h',
          type: 'open_water',
          geometryKind: 'point_radius',
          geometry: { type: 'Point', coordinates: [-72, 44] },
          radiusMeters: 20,
          freshness: 'fresh',
          provisional: false,
          ...over,
        },
      ]).features;
      return String(
        parsed.value.evaluate({ zoom: 12 }, {
          type: 'Polygon',
          properties: feature?.properties ?? {},
        } as never),
      );
    };
    const plain = createExpression(['case', ['get', 'x'], palette.passage, palette.healing], COLOR);
    if (plain.result !== 'success') throw new Error('unreadable');
    const is = (x: boolean) =>
      String(plain.value.evaluate({ zoom: 12 }, { type: 'Polygon', properties: { x } } as never));
    const [passage, caution] = [is(true), is(false)];
    expect(colorOf({ type: 'ridge_crossing' })).toBe(passage);
    expect(colorOf({ type: 'ridge_crossing', healingState: 'none' })).toBe(passage);
    expect(colorOf({ type: 'ridge_crossing', healingState: 'healing_unsafe' })).toBe(caution);
    expect(colorOf({ type: 'ridge_crossing', healingState: 'disputed' })).toBe(caution);
    expect(colorOf({ healingState: 'healing_unsafe' })).toBe(caution);
    expect([passage, caution]).not.toContain(colorOf({}));
  });

  // Danger / healing / passage mean three different things to someone standing on ice, so they must
  // never resolve to the same color in either theme (D34).
  it('keeps danger, healing and passage visually distinct in both themes', () => {
    for (const palette of [HAZARD_PALETTE.white, HAZARD_PALETTE.dark]) {
      const { danger, healing, passage } = palette;
      expect(new Set([danger, healing, passage]).size).toBe(3);
    }
  });
});
