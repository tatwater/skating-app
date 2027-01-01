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
  placeBox,
  placesTooLong,
  pressBay,
  pressLandmark,
  pressSpot,
  resizeSpot,
  searchPlaces,
  spotSizeWords,
  WHERE_SPOT_RADIUS_M,
  type WhereLake,
  waterMeant,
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
      { id: 'small', name: 'Malletts Bay', aliases: ['Coates Cove'], polygon: water(6) },
      { id: 'long', name: 'Inland Sea', polygon: water(54) },
      { id: 'unseen', name: 'Converse Bay' },
    ],
    landmarks: [POINT],
    ...extra,
  };
}
const EVERY = SECTORS.filter((s) => s !== 'head' && s !== 'mouth');

describe('the whole lake, said outright (D695)', () => {
  const whole: Where = { extent: 'whole' };
  const lake = lakeOf(10);

  it('takes the place of everything said before it', () => {
    const before: Where = {
      extent: 'mostly',
      subAreaId: 'small',
      sector: 'N',
      point: landmarkPoint(POINT, 75),
      words: 'off the red barn',
    };
    expect(patchWhere(before, whole)).toEqual(whole);
    expect(patchWhere(undefined, whole)).toEqual(whole);
  });

  it('goes as soon as any place is said, whichever way it is', () => {
    const coord = { lat: 44.05, lng: -72.99 };
    expect(patchPart(whole, 'N')).toEqual({ sector: 'N' });
    expect(pressBay(whole, 'small', lake)).toEqual({ subAreaId: 'small' });
    expect(pressLandmark(whole, POINT, lake)).toEqual({ point: landmarkPoint(POINT, 75) });
    expect(pressSpot(whole, coord, lake)).toEqual({
      point: expect.objectContaining({ coord, radiusMeters: 75 }),
    });
    expect(patchWords(whole, 'the cove')).toEqual({ words: 'the cove' });
    expect(patchWhere(whole, { extent: 'patches' })).toEqual({ extent: 'patches' });
  });

  it('stays where nothing was said, and is taken back by pressing it again', () => {
    expect(patchWords(whole, ' ')).toEqual(whole);
    expect(patchPart(whole, undefined)).toEqual(whole);
    expect(patchWhere(whole, { extent: undefined })).toBeUndefined();
  });

  it('is never what’s left of “all of the bay” once the bay is let go of', () => {
    const allOfTheBay: Where = { extent: 'whole', subAreaId: 'small' };
    expect(pressBay(allOfTheBay, 'small', lake)).toBeUndefined();
    expect(patchWords({ extent: 'whole', words: 'the cove' }, '')).toBeUndefined();
    // Words beside it change nothing else: what was said is still said.
    expect(patchWords(allOfTheBay, 'by the dam')).toEqual({ ...allOfTheBay, words: 'by the dam' });
  });

  it('has no water left to ask for', () => {
    expect(waterUnmarked(whole, lake)).toBe(false);
    expect(waterMeant(whole, lake)).toBeNull();
  });
});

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
    expect(names('coates')).toEqual(['Malletts Bay']);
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
    expect(pressBay({ sector: 'N' }, 'small', null)).toEqual({ sector: 'N', subAreaId: 'small' });
    expect(pressBay({ sector: 'head', subAreaId: 'small' }, 'small', null)).toBeUndefined();
    expect(pressBay({ sector: 'N', subAreaId: 'small' }, 'small', null)).toEqual({ sector: 'N' });
    expect(pressBay({ sector: 'head', subAreaId: 'small' }, 'long', null)).toEqual({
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
    const lost = landmarkLetGo(chosen, far);
    expect(lost).toEqual({ name: 'Thompsons Point', from: chosen.point });
    // Nearer in, it's by the one they chose again; a little way on, still not, and still said.
    const nearer = { lat: 44.2045, lng: -72.9999 };
    expect(markSpot(far, nearer, lakeOf(9), lost)?.point?.name).toBe('Thompsons Point');
    expect(markSpot(far, nearer, lakeOf(9))?.point?.name).toBeUndefined();
    expect(landmarkLetGo(far, markSpot(far, { lat: 44.25, lng: -73 }, lakeOf(9), lost), lost)).toBe(
      lost,
    );
    expect(landmarkLetGoWords('Thompsons Point')).toContain('too far from Thompsons Point');
  });

  it('a name taken off on purpose is no loss, and the chip puts it back where the spot is', () => {
    const marked = markSpot(
      { point: landmarkPoint(POINT, 75) },
      { lat: 44.209, lng: -73 },
      lakeOf(60),
    );
    const off = pressLandmark(marked, POINT, lakeOf(60));
    expect(off?.point).toEqual({ coord: { lat: 44.209, lng: -73 }, radiusMeters: 75 });
    expect(landmarkLetGo(marked, off)).toBeNull();
    expect(pressLandmark(off, POINT, lakeOf(60))).toEqual(marked);
    // A spot they've called something else, a kilometer off, is that somewhere else.
    const theirs = { point: { ...off?.point, name: 'Bird Rock' } } as Where;
    expect(pressLandmark(theirs, POINT, lakeOf(60))?.point?.byName).toBe(true);
  });

  it('a bay and a place that isn’t in it aren’t both the answer: the one said last is', () => {
    // The bay is 6 km from the lake's south end; the point is 22 km up.
    const lake = lakeOf(60);
    const bay: Where = { extent: 'patches', subAreaId: 'small', sector: 'head' };
    const named = { extent: 'patches', point: landmarkPoint(POINT, 75) };
    expect(pressLandmark(bay, POINT, lake)).toEqual(named);
    expect(pressBay({ extent: 'patches', point: landmarkPoint(POINT, 75) }, 'small', lake)).toEqual(
      {
        extent: 'patches',
        subAreaId: 'small',
      },
    );
    expect(markSpot(bay, { lat: 44.3, lng: -72.9 }, lake)).toEqual({
      extent: 'patches',
      point: spot,
    });
    // In it, by what the lake says of them or by where they are, they go together.
    const inBay = { ...POINT, subAreaId: 'small' };
    expect(pressLandmark(bay, inBay, lake)).toEqual({ ...bay, point: landmarkPoint(inBay, 75) });
    expect(
      pressBay({ point: landmarkPoint(inBay, 75) }, 'small', { ...lake, landmarks: [inBay] }),
    ).toEqual({ subAreaId: 'small', point: landmarkPoint(inBay, 75) });
    const close = { lat: 44.02, lng: -72.99 };
    expect(markSpot({ subAreaId: 'small' }, close, lake)?.subAreaId).toBe('small');
    expect(
      pressBay({ point: { coord: close, radiusMeters: 75 } }, 'small', lake)?.point,
    ).toBeDefined();
    // One whose shape nobody has is taken at their word.
    expect(pressLandmark({ subAreaId: 'unseen' }, POINT, lake)?.subAreaId).toBe('unseen');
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
    // With no landmarks to know it by, it's still only a name.
    expect(waterUnmarked(named, { landmarks: [] })).toBe(true);
    expect(waterUnmarked({ ...named, sector: 'N' }, null)).toBe(false);
  });

  it('the water is asked for wherever a whole bay or part is more than they likely mean', () => {
    const lake = lakeOf(60);
    const named: Where = { point: landmarkPoint(POINT, 75) };
    const by = 'the water you mean by Thompsons Point';
    expect(waterMeant(named, lake)).toBe(by);
    expect(waterMeant({ ...named, subAreaId: 'small' }, lake)).toBe(by);
    expect(waterMeant({ ...named, sector: 'N' }, lakeOf(9))).toBe(by);
    expect(waterMeant({ ...named, subAreaId: 'small' }, { ...lake, landmarks: [] })).toBe(by);
    const { name: _, ...unnamed } = landmarkPoint(POINT, 75);
    expect(waterMeant({ point: unnamed }, lake)).toBe('the water you mean by that name');
    expect(waterMeant({ subAreaId: 'long' }, lake)).toBe('the water you mean in Inland Sea');
    // What they said is what they meant, or it's marked.
    for (const where of [
      undefined,
      { subAreaId: 'small' },
      { subAreaId: 'unseen' },
      { sector: 'N' as const },
      { point: spot },
      { subAreaId: 'long', point: spot },
      { words: 'x' },
    ])
      expect(waterMeant(where, lake)).toBeNull();
    expect(waterMeant({ subAreaId: 'gone' }, null)).toBeNull();
  });

  it('marked inside the bay, the spot is the hazard’s and the bay and the landmark stay said', () => {
    const inBay = { ...POINT, subAreaId: 'small' };
    const lake = { ...lakeOf(60), landmarks: [inBay] };
    const near = { lat: 44.03, lng: -72.995 };
    const closer = { ...inBay, point: { lat: 44.03, lng: -73 } };
    const marked = markSpot({ subAreaId: 'small', point: landmarkPoint(closer, 75) }, near, {
      ...lake,
      landmarks: [closer],
    });
    expect(marked).toEqual({
      subAreaId: 'small',
      point: { coord: near, radiusMeters: 75, name: 'Thompsons Point', landmarkId: 'lm1' },
    });
    expect(waterMeant(marked, lake)).toBeNull();
  });
});

it('says how much water a spot is in the units they use, and only about', () => {
  expect(spotSizeWords(75)).toMatch(/^About [\d,]+ ft across$/);
  expect(spotSizeWords(75, 'metric')).toBe('About 150 m across');
  expect(spotSizeWords(2_000)).toBe('About 2.5 miles across');
});

describe('a press on the lake', () => {
  // The box lake's west shore is at -73, and the landmark's name stands on it.
  const inside = { lat: 44.21, lng: -72.99 };

  it('on the water, it’s a spot of the size asked for, or of the one it replaces', () => {
    expect(pressSpot(undefined, inside, lakeOf(60))?.point).toEqual({
      coord: inside,
      radiusMeters: WHERE_SPOT_RADIUS_M,
    });
    const was: Where = { extent: 'patches', point: { coord: inside, radiusMeters: 400 } };
    const moved = pressSpot(was, { lat: 44.4, lng: -72.9 }, lakeOf(60));
    expect(moved).toEqual({
      extent: 'patches',
      point: { coord: { lat: 44.4, lng: -72.9 }, radiusMeters: 400 },
    });
    expect(pressSpot(was, inside, lakeOf(60), { radiusMeters: 800 })?.point?.radiusMeters).toBe(
      800,
    );
    // Pressed where it is, only its size is another: what they called it stays.
    const called: Where = { point: { coord: inside, radiusMeters: 75, name: 'Bird Rock' } };
    expect(pressSpot(called, inside, lakeOf(60), { radiusMeters: 200 })?.point).toEqual({
      coord: inside,
      radiusMeters: 200,
      name: 'Bird Rock',
    });
    // A landmark's own point has no size of its own to keep.
    const named: Where = { point: { ...landmarkPoint(POINT, 2_000) } };
    expect(pressSpot(named, inside, lakeOf(60))?.point?.radiusMeters).toBe(WHERE_SPOT_RADIUS_M);
  });

  it('one that only just misses the lake is brought to its shore', () => {
    const at = pressSpot(undefined, { lat: 44.4, lng: -73.0003 }, lakeOf(60))?.point?.coord;
    expect(at?.lng).toBeCloseTo(-73, 4);
    expect(at?.lat).toBeCloseTo(44.4, 3);
  });

  it('off the lake it’s refused, unless it’s by a landmark and isn’t open water', () => {
    expect(pressSpot(undefined, { lat: 44.4, lng: -73.1 }, lakeOf(60))).toBeNull();
    const byName = { lat: 44.2, lng: -73.0012 };
    expect(pressSpot(undefined, byName, lakeOf(60))?.point).toMatchObject({
      coord: byName,
      landmarkId: 'lm1',
    });
    expect(pressSpot(undefined, byName, lakeOf(60), { marksWater: true })).toBeNull();
  });

  it('with no outline to check it by, it’s taken where it lands', () => {
    const anywhere = { lat: 10, lng: 10 };
    expect(pressSpot(undefined, anywhere, null)?.point?.coord).toEqual(anywhere);
  });
});

describe('where a map goes for an answer on a long lake', () => {
  const across = (box: ReturnType<typeof placeBox>) =>
    box === null ? 0 : (box.maxLat - box.minLat) * 111_320;

  it('to a landmark with the water near it, a bay, or round a spot', () => {
    const lake = lakeOf(60);
    expect(across(placeBox(lake, { point: landmarkPoint(POINT, 75) }))).toBeCloseTo(4_000, -2);
    const bay = placeBox(lake, { subAreaId: 'small' });
    expect(across(bay)).toBeCloseTo(6_000, -2);
    const spot = { coord: { lat: 44.3, lng: -72.9 }, radiusMeters: 75 };
    expect(across(placeBox(lake, { point: spot }))).toBeCloseTo(2_000, -2);
    expect(across(placeBox(lake, { point: { ...spot, radiusMeters: 2_000 } }))).toBeCloseTo(
      8_000,
      -2,
    );
    // The spot is the finer answer.
    expect(across(placeBox(lake, { subAreaId: 'small', point: spot }))).toBeCloseTo(2_000, -2);
  });

  it('nowhere for a lake shown whole, or an answer with no place in it', () => {
    expect(placeBox(lakeOf(9), { subAreaId: 'small' })).toBeNull();
    expect(placeBox(null, { subAreaId: 'small' })).toBeNull();
    expect(placeBox(lakeOf(60), undefined)).toBeNull();
    expect(placeBox(lakeOf(60), { words: 'by the barn' })).toBeNull();
    expect(placeBox(lakeOf(60), { subAreaId: 'unseen' })).toBeNull();
  });
});
