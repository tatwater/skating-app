import type { HazardShape, LatLng } from '@skating/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  crossingLines,
  crossingsAfter,
  isUnchanged,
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
const ON: LatLng = { lat: 43.63, lng: -72.15 };
const FAR: LatLng = { lat: 43.64, lng: -72.15 };

describe('the crossings marked on a ridge that’s being moved', () => {
  it('go along while they’re near enough to be on it, and come off when they aren’t', () => {
    expect(crossingsAfter('pressure_ridge', [ON, FAR], LINE)).toEqual({ along: 1, off: 1 });
    expect(crossingsAfter('pressure_ridge', [], LINE)).toEqual({ along: 0, off: 0 });
  });

  it('are nothing to say with nothing drawn, or on what nobody crosses', () => {
    expect(crossingsAfter('pressure_ridge', [ON], null)).toEqual({ along: 0, off: 0 });
    expect(crossingsAfter('open_water', [ON], LINE)).toEqual({ along: 0, off: 0 });
  });

  it('every one is accounted for: it goes along or it comes off, and what comes off is always said', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            lat: fc.double({ min: 43.62, max: 43.64, noNaN: true }),
            lng: fc.double({ min: -72.16, max: -72.14, noNaN: true }),
          }),
          { maxLength: 8 },
        ),
        (marks) => {
          const after = crossingsAfter('pressure_ridge', marks, LINE);
          expect(after.along + after.off).toBe(marks.length);
          const said = crossingLines(after);
          expect(said.off !== undefined).toBe(after.off > 0);
          expect(said.along !== undefined).toBe(after.along > 0);
        },
      ),
    );
  });

  it('are said one way for one and another for more', () => {
    expect(crossingLines({ along: 0, off: 0 })).toEqual({});
    expect(crossingLines({ along: 1, off: 0 })).toEqual({
      along: 'The crossing you marked on it goes along, to the nearest place on it.',
    });
    expect(crossingLines({ along: 2, off: 0 })).toEqual({
      along: 'The crossings you marked on it go along, each to the nearest place on it.',
    });
    expect(crossingLines({ along: 0, off: 1 })).toEqual({
      off: 'The crossing you marked on it is too far from it now, and comes off the map when you save.',
    });
    expect(crossingLines({ along: 0, off: 2 })).toEqual({
      off: 'The crossings you marked on it are too far from it now, and come off the map when you save.',
    });
    expect(crossingLines({ along: 1, off: 1 })).toEqual({
      along: 'One crossing you marked on it goes along, to the nearest place on it.',
      off: 'One crossing you marked on it is too far from it now, and comes off the map when you save.',
    });
    expect(crossingLines({ along: 2, off: 3 })).toEqual({
      along: '2 of the crossings you marked on it go along, each to the nearest place on it.',
      off: '3 of the crossings you marked on it are too far from it now, and come off the map when you save.',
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
    ...Object.values(crossingLines({ along: 3, off: 3 })),
  ];
  expect(
    all.filter((words) => /\b(safe|clear|solid|skate|good to go|fresh|today|ice)\b/i.test(words)),
  ).toEqual([]);
});
