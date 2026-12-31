import type { CrossingMark, HazardShape } from '@skating/core';
import * as fc from 'fast-check';
import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';

import {
  crossingLines,
  crossingsAfter,
  isUnchanged,
  NO_CROSSINGS,
  NOTHING_CHANGED,
  REDRAW_ONLY,
  RESHAPE_KEEPS,
  RESHAPE_LABEL,
  savedWords,
} from './reshapeModel';

const LINE: HazardShape = {
  geometryKind: 'line',
  geometry: {
    type: 'LineString',
    coordinates: [
      [-72.158, 43.63],
      [-72.142, 43.63],
    ],
  },
  bufferMeters: 10,
};
const ON: CrossingMark = { lat: 43.63, lng: -72.15, radiusMeters: 8 };
const FAR: CrossingMark = { lat: 43.64, lng: -72.15, radiusMeters: 8 };
/** A lake with a point of land coming down into it from the north, 160 m across, past the line. */
const POINTED: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [-72.16, 43.62],
      [-72.14, 43.62],
      [-72.14, 43.64],
      [-72.149, 43.64],
      [-72.149, 43.6295],
      [-72.151, 43.6295],
      [-72.151, 43.64],
      [-72.16, 43.64],
      [-72.16, 43.62],
    ],
  ],
};

describe('the crossings marked on a ridge that’s being moved', () => {
  it('go along while they’re near enough to be on it, and come off when they aren’t', () => {
    expect(crossingsAfter('pressure_ridge', [ON, FAR], LINE, null)).toEqual({
      along: 1,
      far: 1,
      ashore: 0,
    });
    expect(crossingsAfter('pressure_ridge', [], LINE, POINTED)).toEqual(NO_CROSSINGS);
  });

  it('come off where the ridge was redrawn across a point of land and they’d be on it', () => {
    // Marked off the tip of the point, 80 m from the new line, whose nearest place is up on it.
    const tip = { ...ON, lat: 43.6293 };
    const beside = { ...tip, lng: -72.153 };
    expect(crossingsAfter('pressure_ridge', [tip, beside], LINE, POINTED)).toEqual({
      along: 1,
      far: 0,
      ashore: 1,
    });
    // Until the lake's outline is here, nobody can say.
    expect(crossingsAfter('pressure_ridge', [tip, beside], LINE, null)).toEqual({
      along: 2,
      far: 0,
      ashore: 0,
    });
  });

  it('are nothing to say with nothing drawn, or on what nobody crosses', () => {
    expect(crossingsAfter('pressure_ridge', [ON], null, null)).toEqual(NO_CROSSINGS);
    expect(crossingsAfter('open_water', [ON], LINE, null)).toEqual(NO_CROSSINGS);
  });

  it('every one is accounted for: it goes along or it comes off, and what comes off is always said', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            lat: fc.double({ min: 43.62, max: 43.64, noNaN: true }),
            lng: fc.double({ min: -72.16, max: -72.14, noNaN: true }),
            radiusMeters: fc.constant(8),
          }),
          { maxLength: 8 },
        ),
        (marks) => {
          const after = crossingsAfter('pressure_ridge', marks, LINE, POINTED);
          expect(after.along + after.far + after.ashore).toBe(marks.length);
          const said = crossingLines(after);
          expect(said.far !== undefined).toBe(after.far > 0);
          expect(said.ashore !== undefined).toBe(after.ashore > 0);
          expect(said.along !== undefined).toBe(after.along > 0);
        },
      ),
    );
  });

  it('are said one way for one and another for more', () => {
    expect(crossingLines(NO_CROSSINGS)).toEqual({});
    expect(crossingLines({ along: 1, far: 0, ashore: 0 })).toEqual({
      along: 'The crossing you marked on it goes along, to the nearest place on it.',
    });
    expect(crossingLines({ along: 2, far: 0, ashore: 0 })).toEqual({
      along: 'The crossings you marked on it go along, each to the nearest place on it.',
    });
    expect(crossingLines({ along: 0, far: 1, ashore: 0 })).toEqual({
      far: 'The crossing you marked on it is too far from it now, and comes off the map when you save.',
    });
    expect(crossingLines({ along: 0, far: 2, ashore: 0 })).toEqual({
      far: 'The crossings you marked on it are too far from it now, and come off the map when you save.',
    });
    expect(crossingLines({ along: 1, far: 1, ashore: 0 })).toEqual({
      along: 'One crossing you marked on it goes along, to the nearest place on it.',
      far: 'One crossing you marked on it is too far from it now, and comes off the map when you save.',
    });
    expect(crossingLines({ along: 2, far: 3, ashore: 0 })).toEqual({
      along: '2 of the crossings you marked on it go along, each to the nearest place on it.',
      far: '3 of the crossings you marked on it are too far from it now, and come off the map when you save.',
    });
  });

  it('say it’s the land, where it is', () => {
    expect(crossingLines({ along: 0, far: 0, ashore: 1 })).toEqual({
      ashore:
        'The crossing you marked on it would end up on land, and comes off the map when you save.',
    });
    expect(crossingLines({ along: 1, far: 1, ashore: 2 })).toMatchObject({
      far: 'One crossing you marked on it is too far from it now, and comes off the map when you save.',
      ashore:
        '2 of the crossings you marked on it would end up on land, and come off the map when you save.',
    });
  });

  it('are said again once it’s saved', () => {
    expect(savedWords({ moved: 0, removed: 0 })).toBe('Your hazard is where you put it.');
    expect(savedWords({ moved: 1, removed: 1 })).toBe(
      'Your hazard is where you put it. The crossing on it went along. One crossing came off the map.',
    );
    expect(savedWords({ moved: 2, removed: 2 })).toBe(
      'Your hazard is where you put it. The crossings on it went along. 2 crossings came off the map.',
    );
  });
});

it('the drawing they opened is no change to save; nothing drawn is one still to make', () => {
  expect(isUnchanged(LINE, structuredClone(LINE))).toBe(true);
  expect(isUnchanged(LINE, { ...LINE, bufferMeters: 25 })).toBe(false);
  expect(isUnchanged(LINE, null)).toBe(false);
  expect(isUnchanged(null, LINE)).toBe(false);
});

it('nothing said here speaks of the ice, or of a hazard that’s new (D3)', () => {
  const all = [
    RESHAPE_LABEL,
    RESHAPE_KEEPS,
    REDRAW_ONLY,
    NOTHING_CHANGED,
    savedWords({ moved: 3, removed: 3 }),
    ...Object.values(crossingLines({ along: 3, far: 3, ashore: 3 })),
  ];
  expect(
    all.filter((words) => /\b(safe|clear|solid|skate|good to go|fresh|today|ice)\b/i.test(words)),
  ).toEqual([]);
});
