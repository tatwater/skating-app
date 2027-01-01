import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  LANDMARK_KEEP_MAX_M,
  LANDMARK_SNAP_M,
  landmarkKeepMeters,
  landmarkNamedIn,
  landmarkPoint,
  landmarksForSheet,
  nearestLandmark,
  pointFromTap,
  pressLandmarkChip,
  type SheetLandmark,
  searchLandmarks,
} from './landmarkWhere';

function lm(name: string, extra: Partial<SheetLandmark> = {}): SheetLandmark {
  return {
    _id: `id-${name}`,
    name,
    kind: 'island',
    point: { lat: 44.5, lng: -73.3 },
    aliases: [],
    prominence: 2,
    ...extra,
  };
}

const apple = lm('Apple Island', { prominence: 9, point: { lat: 44.6, lng: -73.3 } });
const gull = lm('Gull Rock', {
  prominence: 2,
  point: { lat: 44.5, lng: -73.3 },
  subAreaId: 'bay1',
});
const cedar = lm('Cedar Island', {
  prominence: 2,
  point: { lat: 44.7, lng: -73.3 },
  aliases: ['Cedar Is'],
});

describe('landmarksForSheet', () => {
  it('ranks by prominence, then name, and says how many more', () => {
    expect(landmarksForSheet([gull, cedar, apple], { limit: 2 })).toEqual({
      chips: [apple, cedar],
      more: 1,
    });
  });

  it('with the bay the lake was found by, its own come first, then the nearest, however well known', () => {
    const ring = [
      [-73.31, 44.48],
      [-73.29, 44.48],
      [-73.29, 44.52],
      [-73.31, 44.52],
      [-73.31, 44.48],
    ];
    const bay = {
      lat: 44.5,
      lng: -73.3,
      bay: { type: 'Polygon' as const, coordinates: [ring] },
    };
    const buoy = lm('Buoy Rock', { prominence: 3, point: { lat: 44.515, lng: -73.3 } });
    const far = lm('Far Island', { prominence: 9, point: { lat: 44.9, lng: -73.3 } });
    expect(landmarksForSheet([far, cedar, gull, buoy], { bay }).chips.map((l) => l.name)).toEqual([
      'Buoy Rock',
      'Gull Rock',
      'Cedar Island',
      'Far Island',
    ]);
  });

  it('scopes to the chosen bay', () => {
    expect(landmarksForSheet([gull, cedar, apple], { subAreaId: 'bay1' })).toEqual({
      chips: [gull],
      more: 0,
    });
  });
});

describe('searchLandmarks', () => {
  it('finds by any spelling, most prominent first, and nothing for an empty query', () => {
    expect(searchLandmarks([gull, cedar, apple], 'is').map((l) => l.name)).toEqual([
      'Apple Island',
      'Cedar Island',
    ]);
    expect(searchLandmarks([cedar], 'cedar is')).toEqual([cedar]);
    expect(searchLandmarks([cedar], '  ')).toEqual([]);
  });
});

describe('a tap on the lake', () => {
  it('takes the name of a landmark within the snap, and keeps where it landed', () => {
    const tap = { lat: 44.5005, lng: -73.3 };
    expect(nearestLandmark(tap, [apple, gull])).toBe(gull);
    expect(pointFromTap(tap, [apple, gull], 75)).toEqual({
      coord: tap,
      radiusMeters: 75,
      name: 'Gull Rock',
      landmarkId: 'id-Gull Rock',
    });
  });

  it('stays an unnamed tap beyond the snap', () => {
    const far = { lat: 44.55, lng: -73.3 };
    expect(nearestLandmark(far, [apple, gull])).toBeNull();
    expect(pointFromTap(far, [apple, gull], 75)).toEqual({ coord: far, radiusMeters: 75 });
    expect(LANDMARK_SNAP_M).toBeGreaterThan(75);
  });

  it('a chosen landmark is its own point, name and id', () => {
    expect(landmarkPoint(apple, 150)).toEqual({
      coord: apple.point,
      radiusMeters: 150,
      name: 'Apple Island',
      landmarkId: 'id-Apple Island',
      byName: true,
    });
  });

  it('a chip pressed fresh chooses the landmark, pressed again clears it, and on a tap drops only the name', () => {
    const chosen = pressLandmarkChip(undefined, apple, 75);
    expect(chosen).toEqual(landmarkPoint(apple, 75));
    expect(pressLandmarkChip(chosen, apple, 75)).toBeUndefined();
    // Another landmark's chip replaces the choice.
    expect(pressLandmarkChip(chosen, gull, 75)).toEqual(landmarkPoint(gull, 75));
    // A tap named for Gull Rock keeps its spot and radius when the lit chip is pressed…
    const tap = pointFromTap({ lat: 44.5005, lng: -73.3 }, [apple, gull], 120);
    const unnamed = pressLandmarkChip(tap, gull, 75);
    expect(unnamed).toEqual({ coord: { lat: 44.5005, lng: -73.3 }, radiusMeters: 120 });
    // …and pressed again, takes the name back without moving: on and off, never the spot.
    expect(pressLandmarkChip(unnamed, gull, 75)).toEqual(tap);
    // A tap too far from a landmark to be near it gives way to the landmark chosen by name.
    const far = { coord: { lat: 44.6, lng: -73.3 }, radiusMeters: 75 };
    expect(pressLandmarkChip(far, gull, 75)).toEqual(landmarkPoint(gull, 75));
  });

  it('a tap that lands on a label is still a tap — it never says it was chosen by name', () => {
    expect(pointFromTap(apple.point, [apple, gull], 75)).not.toHaveProperty('byName');
  });
});

describe('landmarkNamedIn', () => {
  const shelburne = { name: 'Shelburne Point', aliases: [] };
  const town = { name: 'Shelburne', aliases: [] };
  const gut = { name: 'The Gut Passage', aliases: ['the gut passage'] };
  const rock = { name: 'Bird Poop Rock', aliases: ["the gulls' rock"] };

  it('finds the landmark a phrase names, the longest name winning', () => {
    expect(landmarkNamedIn('a wind hole off Shelburne Point', [town, shelburne])).toBe(shelburne);
    expect(landmarkNamedIn('skated to Shelburne and back', [town, shelburne])).toBe(town);
    expect(landmarkNamedIn('through the gut passage', [gut])).toBe(gut);
    expect(landmarkNamedIn("west of the gulls' rock", [rock])).toBe(rock);
  });

  it('names nothing for a part of a word, a generic word alone, a tie, or no match', () => {
    expect(landmarkNamedIn('the gut passageway', [gut])).toBeNull();
    const thePoint = { name: 'The Point', aliases: [] };
    expect(landmarkNamedIn('off Shelburne Point', [thePoint])).toBeNull();
    expect(landmarkNamedIn('a crack off the point', [thePoint])).toBe(thePoint);
    expect(landmarkNamedIn('Point', [thePoint])).toBe(thePoint);
    const theGut = { name: 'The Gut', aliases: [] };
    expect(landmarkNamedIn('open water through the gut', [theGut])).toBe(theGut);
    const longA = { name: 'Long Point', aliases: [] };
    const longB = { name: 'Long Point', aliases: [] };
    expect(landmarkNamedIn('off Long Point', [longA, longB])).toBeNull();
    expect(landmarkNamedIn('off Long Point', [longA])).toBe(longA);
    expect(landmarkNamedIn('north end', [gut, rock])).toBeNull();
    expect(landmarkNamedIn('', [gut])).toBeNull();
  });
});

describe('a landmark chosen, then the water marked', () => {
  // Apple Island; a degree of latitude is 111.2 km.
  const off = (meters: number) => ({ lat: 44.6 + meters / 111_195, lng: -73.3 });
  const chosen = landmarkPoint(apple, 75);

  it('keeps its name for a tenth of the lake, never under what a tap is named from or over 2 km', () => {
    expect(landmarkKeepMeters()).toBe(LANDMARK_SNAP_M);
    expect(landmarkKeepMeters(900)).toBe(LANDMARK_SNAP_M);
    expect(landmarkKeepMeters(8_000)).toBe(800);
    expect(landmarkKeepMeters(171_000)).toBe(LANDMARK_KEEP_MAX_M);
  });

  it('never keeps a name at less than a tap’s reach, nor past the most, and longer lakes reach no less (property)', () => {
    fc.assert(
      fc.property(fc.nat(300_000), fc.nat(300_000), (a, b) => {
        const [short, long] = [Math.min(a, b), Math.max(a, b)];
        expect(landmarkKeepMeters(short)).toBeGreaterThanOrEqual(LANDMARK_SNAP_M);
        expect(landmarkKeepMeters(long)).toBeLessThanOrEqual(LANDMARK_KEEP_MAX_M);
        expect(landmarkKeepMeters(long)).toBeGreaterThanOrEqual(landmarkKeepMeters(short));
      }),
    );
  });

  it('is a spot where they pressed, by that name and never by its label point', () => {
    const at = off(1_500);
    expect(pointFromTap(at, [apple, gull], 75, { from: chosen, lakeLengthM: 30_000 })).toEqual({
      coord: at,
      radiusMeters: 75,
      name: 'Apple Island',
      landmarkId: 'id-Apple Island',
    });
  });

  it('past that it’s a spot with no name', () => {
    const at = off(1_500);
    expect(pointFromTap(at, [apple, gull], 75, { from: chosen, lakeLengthM: 12_000 })).toEqual({
      coord: at,
      radiusMeters: 75,
    });
  });

  it('the one they chose beats one nearer; moved again, it’s by whichever it lands on', () => {
    const near = lm('Nearer Rock', { _id: 'near', point: off(1_000) });
    const first = pointFromTap(off(1_010), [apple, near], 75, {
      from: chosen,
      lakeLengthM: 30_000,
    });
    expect(first.name).toBe('Apple Island');
    const again = pointFromTap(off(1_020), [apple, near], 75, { from: first, lakeLengthM: 30_000 });
    expect(again.name).toBe('Nearer Rock');
    // Moved off both, it's still by the one it had.
    const last = pointFromTap(off(1_400), [apple, near], 75, { from: again, lakeLengthM: 30_000 });
    expect(last.name).toBe('Nearer Rock');
  });

  it('a spot moved keeps the size it was given; a landmark’s own size was never anyone’s', () => {
    const sized = { coord: off(10), radiusMeters: 800 };
    expect(pointFromTap(off(900), [], 75, { from: sized }).radiusMeters).toBe(800);
    expect(
      pointFromTap(off(900), [apple], 75, { from: { ...chosen, radiusMeters: 400 } }).radiusMeters,
    ).toBe(75);
  });

  it('a landmark gone from the lake since gives no name', () => {
    expect(pointFromTap(off(10), [], 75, { from: chosen, lakeLengthM: 30_000 })).toEqual({
      coord: off(10),
      radiusMeters: 75,
    });
  });
});
