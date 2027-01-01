import type { Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { silhouetteRings } from './bodySilhouette';
import { landmarkPoint, type SheetLandmark } from './landmarkWhere';
import { SECTORS } from './types';
import { WHERE_POINT_RADIUS_MAX_M, type Where } from './where';
import {
  asksForPlace,
  landmarkLetGo,
  landmarkLetGoWords,
  markSpot,
  partsToOffer,
  patchPart,
  patchWhere,
  patchWords,
  placesTooLong,
  pressBay,
  resizeSpot,
  searchPlaces,
  spotSizeWords,
  WHERE_SPOT_RADIUS_M,
  type WhereLake,
  waterUnmarked,
} from './wherePick';

/** A box of water `km` north to south and a third of that across. */
function water(km: number, lat = 44): Polygon {
  const [h, w] = [km / 111.32, km / 3 / 80];
  const ring = [
    [-73, lat],
    [-73 + w, lat],
    [-73 + w, lat + h],
    [-73, lat + h],
    [-73, lat],
  ];
  return { type: 'Polygon', coordinates: [ring] };
}
const POINT: SheetLandmark = {
  _id: 'lm1',
  name: 'Thompsons Point',
  kind: 'point',
  point: { lat: 44.2, lng: -73 },
  aliases: ['Thompson Pt'],
  prominence: 5,
};
function lakeOf(km: number, extra: Partial<WhereLake> = {}): WhereLake {
  const polygon = water(km);
  return {
    polygon,
    silhouette: silhouetteRings(polygon),
    bays: [
      { id: 'small', name: 'Malletts Bay', polygon: water(6) },
      { id: 'long', name: 'Inland Sea', polygon: water(54) },
      { id: 'unseen', name: 'Converse Bay' },
    ],
    landmarks: [POINT],
    ...extra,
  };
}
const EVERY = SECTORS.filter((s) => s !== 'head' && s !== 'mouth');

describe('the parts a lake is offered by', () => {
  it('a shorter lake keeps its ends, sides and middle; a long one only its shore', () => {
    const short = partsToOffer(lakeOf(9));
    expect(short).toEqual(expect.arrayContaining(['N', 'S', 'E', 'W', 'middle', 'near_shore']));
    expect(partsToOffer(lakeOf(60))).toEqual(['near_shore']);
    expect(asksForPlace(lakeOf(9))).toBe(false);
    expect(asksForPlace(lakeOf(60))).toBe(true);
    expect(asksForPlace(null)).toBe(false);
  });

  it('a bay is offered its own, on any lake, unless it’s as long as one', () => {
    for (const km of [9, 60]) {
      const lake = lakeOf(km);
      expect(partsToOffer(lake, { subAreaId: 'small' })).toEqual([...EVERY, 'head', 'mouth']);
      expect(partsToOffer(lake, { subAreaId: 'long' })).toEqual(['near_shore']);
      // Nobody can say it's long, so nothing's taken from it.
      expect(partsToOffer(lake, { subAreaId: 'unseen' })).toEqual([...EVERY, 'head', 'mouth']);
    }
  });

  it('one already given stays on offer while it’s the answer', () => {
    expect(partsToOffer(lakeOf(60), { sector: 'E' })).toEqual(['E', 'near_shore']);
    expect(partsToOffer(lakeOf(60), { sector: 'mouth', subAreaId: 'long' })).toEqual([
      'near_shore',
      'mouth',
    ]);
  });

  it('on its way, none are shown to be taken back; never coming, all of them are', () => {
    const none = { polygon: null, silhouette: null };
    expect(partsToOffer(lakeOf(60, { ...none, outlinePending: true }))).toEqual(['near_shore']);
    expect(partsToOffer(lakeOf(60, none))).toEqual(EVERY);
    expect(partsToOffer(null)).toEqual(EVERY);
  });

  it('says which are too long, for what’s read from writing', () => {
    expect(placesTooLong(lakeOf(60))).toEqual({ lake: true, bayIds: ['long'] });
    expect(placesTooLong(lakeOf(9)).lake).toBe(false);
    expect(placesTooLong(null)).toEqual({ lake: false, bayIds: [] });
  });
});

describe('finding a place', () => {
  it('finds bays and landmarks, however they’re spelled', () => {
    const names = (query: string) => {
      const { bays, landmarks } = searchPlaces(lakeOf(60), query);
      return [...bays, ...landmarks].map((p) => p.name);
    };
    expect(names('mallett’s')).toEqual(['Malletts Bay']);
    expect(names('THOMPSON')).toEqual(['Thompsons Point']);
    expect(names('bay')).toEqual(['Malletts Bay', 'Converse Bay']);
    expect(names('  ')).toEqual([]);
    expect(searchPlaces(null, 'bay')).toEqual({ bays: [], landmarks: [] });
  });
});

describe('what each press makes of the answer', () => {
  const spot = { coord: { lat: 44.3, lng: -72.9 }, radiusMeters: 75 };

  it('a part takes a spot’s place, and a bay let go takes its own words with it', () => {
    expect(patchPart({ point: spot, words: 'x' }, 'N')).toEqual({ sector: 'N', words: 'x' });
    expect(patchPart({ sector: 'N' }, undefined)).toBeUndefined();
    expect(pressBay({ sector: 'N' }, 'small')).toEqual({ sector: 'N', subAreaId: 'small' });
    expect(pressBay({ sector: 'head', subAreaId: 'small' }, 'small')).toBeUndefined();
    expect(pressBay({ sector: 'N', subAreaId: 'small' }, 'small')).toEqual({ sector: 'N' });
    expect(pressBay({ sector: 'head', subAreaId: 'small' }, 'long')).toEqual({
      sector: 'head',
      subAreaId: 'long',
    });
    expect(patchWhere({ sector: 'N' }, { sector: undefined })).toBeUndefined();
  });

  it('words come and go by themselves, and stay beside a place picked after', () => {
    const said = patchWords(undefined, 'off the red barn ');
    expect(said).toEqual({ words: 'off the red barn ' });
    expect(markSpot(said, spot.coord, lakeOf(60))).toEqual({
      words: 'off the red barn ',
      point: spot,
    });
    expect(patchWords({ sector: 'N', words: 'x' }, '  ')).toEqual({ sector: 'N' });
    expect(patchWords({ words: 'x' }, '')).toBeUndefined();
  });

  it('a landmark, then the water off it: a spot by that name, in place of any part', () => {
    const chosen: Where = { sector: 'E', point: landmarkPoint(POINT, WHERE_SPOT_RADIUS_M) };
    const near = { lat: 44.21, lng: -73 };
    const marked = markSpot(chosen, near, lakeOf(60));
    expect(marked).toEqual({
      point: { coord: near, radiusMeters: 75, name: 'Thompsons Point', landmarkId: 'lm1' },
    });
    expect(landmarkLetGo(chosen, marked)).toBeNull();
    // The same mile on a shorter lake is somewhere else.
    const far = markSpot(chosen, near, lakeOf(9));
    expect(far).toEqual({ point: { coord: near, radiusMeters: 75 } });
    expect(landmarkLetGo(chosen, far)).toBe('Thompsons Point');
    expect(landmarkLetGoWords('Thompsons Point')).toContain('too far from Thompsons Point');
  });

  it('nothing is let go by moving a spot that had no name, or taking one away', () => {
    expect(landmarkLetGo({ point: spot }, { point: spot })).toBeNull();
    expect(landmarkLetGo({ point: landmarkPoint(POINT, 75) }, undefined)).toBeNull();
    expect(markSpot(undefined, spot.coord, null)).toEqual({ point: spot });
  });

  it('a spot goes from its first size to the most a place may be in six presses, and back', () => {
    let where: Where | undefined = { point: { ...spot, name: 'Bird Rock' } };
    const sizes: number[] = [];
    for (let i = 0; i < 6; i++) {
      where = resizeSpot(where, 1);
      sizes.push(where?.point?.radiusMeters ?? 0);
    }
    expect(sizes).toEqual([100, 200, 400, 800, 1_200, WHERE_POINT_RADIUS_MAX_M]);
    expect(where?.point?.name).toBe('Bird Rock');
    expect(resizeSpot(where, 1)).toBe(where);
    for (let i = 0; i < 20; i++) where = resizeSpot(where, -1);
    expect(where?.point?.radiusMeters).toBe(10);
  });

  it('only a spot has a size: a landmark by name, a part and nothing have none', () => {
    const named: Where = { point: landmarkPoint(POINT, 75) };
    expect(resizeSpot(named, 1)).toBe(named);
    expect(resizeSpot({ sector: 'N' }, 1)).toEqual({ sector: 'N' });
    expect(resizeSpot(undefined, 1)).toBeUndefined();
  });

  it('a landmark’s name alone marks no water; a bay beside it, or a spot, does', () => {
    const lake = lakeOf(60);
    const named: Where = { point: landmarkPoint(POINT, 75) };
    expect(waterUnmarked(named, lake)).toBe(true);
    expect(waterUnmarked({ ...named, subAreaId: 'small' }, lake)).toBe(false);
    expect(waterUnmarked({ point: spot }, lake)).toBe(false);
    expect(waterUnmarked({ words: 'x' }, lake)).toBe(false);
    expect(waterUnmarked(undefined, lake)).toBe(false);
  });
});

it('says how much water a spot is in the units they use, and only about', () => {
  expect(spotSizeWords(75)).toMatch(/^About [\d,]+ ft across$/);
  expect(spotSizeWords(75, 'metric')).toBe('About 150 m across');
  expect(spotSizeWords(2_000)).toMatch(/^About [\d.]+ mi across$/);
});
