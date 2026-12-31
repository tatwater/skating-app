import { type HazardShape, type HazardType, tellHazardsApart } from '@skating/core';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HazardBundlePromptView } from '../HazardBundlePrompt';
import { tellRowsApart } from './lake/lakeModel';
import { hazardChoiceLine } from './map/HazardChooser';
import { hazardMarksFrom } from './map/mapDerive';
import { tellSheetHazards } from './sheet/tellSheetHazards';
import type { SheetBody } from './sheet/useSheetBody';

/**
 * How big a hazard is, in every place that says so: a stretch of shore is said as one on its page and was
 * said as "An area about 900 ft across" on the lists, which had dropped what the lake left of it on the way.
 */

vi.mock('@/lib/units', () => ({ useUnits: () => 'us' }));

const at = (east: number, north: number) => [
  -72.1 + east / (111_320 * Math.cos((43.6 * Math.PI) / 180)),
  43.6 + north / 111_320,
];
const box = (south: number, north: number) => ({
  type: 'Polygon' as const,
  coordinates: [[at(0, south), at(268, south), at(268, north), at(0, north), at(0, south)]],
});

/** A stretch of shore as the server sends it: what was drawn, and beside it what the lake left of that. */
const row = {
  _id: 'h1',
  waterBodyId: 'b1',
  type: 'thin_ice' as HazardType,
  geometryKind: 'polygon' as const,
  geometry: box(-25, 25),
  clippedFootprint: box(0, 25),
  bbox: { minLat: 43.6, maxLat: 43.6003, minLng: -72.1, maxLng: -72.0966 },
  firstReportedAt: Date.now() - 3_600_000,
  createdAt: Date.now() - 3_600_000,
  lastConfirmedAt: Date.now() - 3_600_000,
  confirmCount: 1,
  freshness: 'fresh' as const,
  provisional: false,
};
const shape: HazardShape = { geometryKind: row.geometryKind, geometry: row.geometry };

const places: Record<string, () => string | null | undefined> = {
  'the hazard’s page': () =>
    tellHazardsApart([
      { id: 'h1', type: row.type, shape, clippedFootprint: row.clippedFootprint },
    ]).get('h1')?.drawn,
  'the lake’s list': () => tellRowsApart([row]).get('h1')?.drawn,
  'the report sheet': () =>
    tellSheetHazards(
      {
        hazards: [
          {
            id: 'h1',
            type: row.type,
            shape,
            clippedFootprint: row.clippedFootprint,
            bbox: row.bbox,
          },
        ],
        landmarks: [],
        frame: null,
      } as unknown as SheetBody,
      'us',
    ).get('h1')?.drawn,
  'the map’s bubble and its “2 hazards here” list': () => {
    const [mark] = hazardMarksFrom(
      {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: row.clippedFootprint,
            properties: { hazardId: 'h1', hazardType: row.type },
          },
        ],
      },
      [row],
    );
    return mark && hazardChoiceLine(mark, Date.now());
  },
  'the offer to put your own in a report': () =>
    render(<HazardBundlePromptView candidates={[row]} selectedIds={[]} onToggle={() => {}} />)
      .container.textContent,
};

describe('a stretch of shore', () => {
  for (const [place, words] of Object.entries(places))
    it(`is said as one, by how long it is, in ${place}`, () => {
      expect(words()).toMatch(/A stretch of shore about 8[78]\d ft long, reaching about 80 ft out/);
      expect(words()).not.toContain('An area');
    });
});
