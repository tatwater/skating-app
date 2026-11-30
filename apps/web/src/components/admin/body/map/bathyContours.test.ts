import { Color, expression } from '@maplibre/maplibre-gl-style-spec';
import { contourBodyKey, d3Banned } from '@skating/core';
import { describe, expect, it } from 'vitest';

import { contourColorByBand, contourWidthByBand } from '@/components/skater/map/mapPalette';
import { MASCOMA_SCENE } from '../frame/bodyFixtures';
import {
  BATHY_WORDS,
  bathyScene,
  CONTOURS_ITEM_ID,
  consoleDepthRamp,
  contourStroke,
  withBathy,
} from './bathyContours';
import { adminToken, type BodyMapMode } from './bodyMapPalette';
import { drawScene, layerSwitches, mergeScenes, rackRows } from './bodyScene';

const ARCHIVE = 'https://tiles.example/dev/bathymetry.pmtiles';
const BODY = { _id: 'j57mascoma0000000000000000000000', externalId: 'way/123' };
const FAILED = { failed: true as const, pending: false, retry: () => {} };

/** The Bathy row as the console's rack draws it, for a deployment and a coverage answer. */
function bathyRow(
  archive: string,
  coverage: Parameters<typeof bathyScene>[1],
  operator: { bathy?: boolean } = {},
) {
  const scene = withBathy(MASCOMA_SCENE, bathyScene(archive, coverage, BODY));
  return rackRows(scene.items, layerSwitches(scene.layers, operator), scene.notes).find(
    (r) => r.layer === 'bathy',
  );
}

describe('the Bathy row’s rule', () => {
  // Every deployment × every coverage answer: no row, a disabled row with its reason, or on offer.
  it.each([
    ['', { hasBathymetry: true }, 'absent'],
    ['', { hasBathymetry: false }, 'absent'],
    ['', undefined, 'absent'],
    ['', FAILED, 'absent'],
    [ARCHIVE, undefined, BATHY_WORDS.checking],
    // Withheld from the viewer's role: nothing to say, so no row.
    [ARCHIVE, null, 'absent'],
    [ARCHIVE, FAILED, BATHY_WORDS.unchecked],
    [ARCHIVE, { hasBathymetry: false }, BATHY_WORDS.none],
    [ARCHIVE, { hasBathymetry: true }, 'offered'],
  ] as const)('archive %j, coverage %j → %s', (archive, coverage, expected) => {
    const row = bathyRow(archive, coverage);
    if (expected === 'absent') {
      expect(row).toBeUndefined();
    } else if (expected === 'offered') {
      expect(row).toEqual({ layer: 'bathy', on: false, available: true });
    } else {
      expect(row).toEqual({ layer: 'bathy', on: false, available: false, why: expected });
    }
  });

  it('is off until switched on, and on once switched — only while offered', () => {
    expect(bathyRow(ARCHIVE, { hasBathymetry: true }, { bathy: true })?.on).toBe(true);
    expect(bathyRow(ARCHIVE, { hasBathymetry: false }, { bathy: true })?.on).toBe(false);
  });

  it('keeps every other row as it was, whatever the Bathy row does', () => {
    const scene = withBathy(MASCOMA_SCENE, bathyScene('', undefined, BODY));
    const rows = rackRows(scene.items, layerSwitches(scene.layers), scene.notes);
    const before = rackRows(MASCOMA_SCENE.items, layerSwitches(MASCOMA_SCENE.layers));
    expect(rows).toEqual(before.filter((r) => r.layer !== 'bathy'));
  });

  it('offers the body’s lines by the archive’s own key, falling back to the Convex id', () => {
    const [item] = bathyScene(ARCHIVE, { hasBathymetry: true }, BODY).items;
    expect(item).toEqual({
      kind: 'contours',
      id: CONTOURS_ITEM_ID,
      layer: 'bathy',
      archive: ARCHIVE,
      bodyKey: 'way/123',
    });
    const [bare] = bathyScene(ARCHIVE, { hasBathymetry: true }, { _id: BODY._id }).items;
    expect(bare?.bodyKey).toBe(contourBodyKey(undefined, BODY._id));
  });
});

describe('the scene the map draws', () => {
  const offered = withBathy(MASCOMA_SCENE, bathyScene(ARCHIVE, { hasBathymetry: true }, BODY));

  it('hands the map the lines only while the Bathy layer is on', () => {
    expect(drawScene(offered, layerSwitches(offered.layers)).contours).toBeNull();
    const on = drawScene(offered, layerSwitches(offered.layers, { bathy: true })).contours;
    expect(on?.bodyKey).toBe('way/123');
  });

  it('keeps the frame’s notes under a tab’s scene, a tab’s own note winning', () => {
    const absent = withBathy(MASCOMA_SCENE, bathyScene('', undefined, BODY));
    expect(mergeScenes(absent, { items: [] }).notes).toEqual({ bathy: null });
    expect(mergeScenes(absent, { items: [], notes: { bathy: 'x' } }).notes).toEqual({ bathy: 'x' });
    // A scene with no notes on either side gains none.
    expect(mergeScenes(MASCOMA_SCENE, { items: [] })).not.toHaveProperty('notes');
  });
});

/** Compile a data-driven paint expression the way MapLibre will, and evaluate it at one depth. */
function evaluate(value: unknown, type: 'color' | 'number', depthFt: number) {
  const compiled = expression.createExpression(value, {
    type,
    'property-type': 'data-driven',
    expression: { interpolated: false, parameters: ['zoom', 'feature'] },
  } as never);
  if (compiled.result !== 'success') throw new Error('expression did not compile');
  return compiled.value.evaluate({ zoom: 12 }, {
    type: 'Feature',
    properties: { depthFt },
    geometry: { type: 'LineString', coordinates: [] },
  } as never);
}

describe('the lines’ paint', () => {
  const depths = [0, 3, 5, 9, 10, 15, 20, 25, 30, 44, 45, 50, 69, 70, 75, 100, 250];
  const modes: BodyMapMode[] = ['light', 'dark'];

  it('is the admin surface’s depth ramp, in the map’s ink mode', () => {
    for (const mode of modes) {
      const ramp = consoleDepthRamp(mode);
      expect(ramp.lines).toHaveLength(7);
      expect(ramp.lines[3]).toBe(adminToken(mode, 'depth-3-line'));
      expect(ramp.indexes[0]).toBe(adminToken(mode, 'depth-0-index'));
      expect(ramp.fills[6]).toBe(adminToken(mode, 'depth-6'));
    }
  });

  it('draws on a still exactly as the GL layer paints it, at every depth and in both modes', () => {
    for (const mode of modes) {
      const color = contourColorByBand(consoleDepthRamp(mode));
      for (const depth of depths) {
        const stroke = contourStroke(depth);
        const gl = Color.parse(String(evaluate(color, 'color', depth))) as Color;
        expect(gl.toString(), `${mode} ${depth} ft`).toBe(
          (Color.parse(adminToken(mode, stroke.token)) as Color).toString(),
        );
        expect(evaluate(contourWidthByBand(), 'number', depth)).toBe(stroke.width);
      }
    }
  });
});

describe('the words', () => {
  it('say nothing about ice (D3)', () => {
    for (const words of Object.values(BATHY_WORDS)) expect(d3Banned(words), words).toBeNull();
  });
});
