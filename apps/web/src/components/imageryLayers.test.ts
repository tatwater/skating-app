import type * as maplibregl from 'maplibre-gl';
import { describe, expect, it } from 'vitest';
import { FREEZE_UP_LAYER_PREFIX, insertBeforeLayerId } from './imageryLayers';

describe('insertBeforeLayerId — where a photograph goes in the basemap', () => {
  /** Ordered ids, bottom of the stack first, and whatever `getLayer` can find among them. */
  const styleOf = (ids: string[] | null) =>
    ({
      getStyle: () => (ids === null ? undefined : { layers: ids.map((id) => ({ id })) }),
      getLayer: (id: string) => (ids?.includes(id) ? { id } : undefined),
    }) as unknown as maplibregl.Map;

  it('⚠ takes the first road AFTER water, not the first road — Protomaps puts a runway below it', () => {
    // The first anchor's bug: `roads_runway` sits under `water`, so the photograph went under the
    // basemap's own water fill and showed only as a fringe round the shore.
    expect(insertBeforeLayerId(styleOf(['roads_runway', 'earth', 'water', 'roads_minor']))).toBe(
      'roads_minor',
    );
  });

  it('sits directly on top of water when no road follows it', () => {
    expect(insertBeforeLayerId(styleOf(['roads_runway', 'water', 'buildings']))).toBe('buildings');
    expect(insertBeforeLayerId(styleOf(['earth', 'water']))).toBeUndefined();
  });

  it('falls back to any road, then the app’s water fill, without a `water` layer', () => {
    expect(insertBeforeLayerId(styleOf(['earth', 'roads_minor', 'water-fill']))).toBe(
      'roads_minor',
    );
    expect(insertBeforeLayerId(styleOf(['earth', 'water-fill']))).toBe('water-fill');
  });

  it('appends rather than throwing when there is no style yet', () => {
    expect(insertBeforeLayerId(styleOf(null))).toBeUndefined();
  });
});

describe('FREEZE_UP_LAYER_PREFIX', () => {
  it('is the prefix every freeze-up raster id carries, read by both anchors', () => {
    // `useFreezeUpFrame` names its layers from it and the summer aerial's anchor searches for it:
    // one string, so a frame is always found and the aerial always lands under it.
    expect(FREEZE_UP_LAYER_PREFIX).toBe('freeze-up-frame-raster');
  });
});
