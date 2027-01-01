import {
  type HazardDraft,
  landmarkPoint,
  type SheetLandmark,
  silhouetteRings,
  type Where,
  type WhereLake,
} from '@skating/core';
import type { Polygon } from 'geojson';
import { describe, expect, it, vi } from 'vitest';
import {
  askForWater,
  draftForWhere,
  focusForWhere,
  offTheLake,
  onTheLake,
  resizeMark,
  takeWhereAsk,
  type WhereAsk,
  whereAskWords,
  whereFromDraft,
  whereToKeep,
} from './whereDraw';

/** Forty miles of water, north to south, its west shore at -73. */
const outline: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [-73, 44],
      [-72.8, 44],
      [-72.8, 44.58],
      [-73, 44.58],
      [-73, 44],
    ],
  ],
};
const POINT: SheetLandmark = {
  _id: 'lm1',
  name: 'Thompsons Point',
  kind: 'point',
  point: { lat: 44.2, lng: -73 },
  aliases: [],
  prominence: 5,
};
const lake: WhereLake = {
  polygon: outline,
  silhouette: silhouetteRings(outline),
  bays: [],
  landmarks: [POINT],
};
const named: Where = { extent: 'patches', point: landmarkPoint(POINT, 75) };
const askOf = (over: Partial<WhereAsk> = {}): WhereAsk => ({
  reportId: 'r1',
  question: 'Where was the open water?',
  where: named,
  type: 'open_water',
  lake,
  now: () => named,
  keep: vi.fn(),
  ...over,
});
const spot = (lat: number, lng: number, radiusMeters = 75): HazardDraft => ({
  geometryKind: 'point_radius',
  coord: { lat, lng },
  radiusMeters,
});

describe('what the map opens with', () => {
  it('nothing marked where a landmark was only named, and the map goes to it', () => {
    const ask = askOf();
    expect(draftForWhere(ask)).toEqual({
      geometryKind: 'point_radius',
      coord: null,
      radiusMeters: 75,
    });
    expect(focusForWhere(ask)?.lat).toBeCloseTo(44.2, 3);
    expect(whereAskWords(ask, draftForWhere(ask))).toBe(
      'Tap the water you mean by Thompsons Point.',
    );
  });

  it('in a bay too long to mean all of, the water in it', () => {
    const sea = { id: 'sea', name: 'Inland Sea', polygon: outline };
    const ask = askOf({ where: { subAreaId: 'sea' }, lake: { ...lake, bays: [sea] } });
    expect(whereAskWords(ask, draftForWhere(ask))).toBe('Tap the water you mean in Inland Sea.');
    const { type: _, ...anywhere } = ask;
    expect(whereAskWords(anywhere, draftForWhere(ask))).toBe('Tap the spot on the lake.');
  });

  it('goes to the bay they chose, on a lake short enough to show whole too', () => {
    const square = (west: number, south: number, size: number): Polygon => ({
      type: 'Polygon',
      coordinates: [
        [
          [west, south],
          [west + size, south],
          [west + size, south + size],
          [west, south + size],
          [west, south],
        ],
      ],
    });
    const pond = square(-73, 44, 0.05);
    const cove = { id: 'cove', name: 'Mill Cove', polygon: square(-73, 44, 0.01) };
    const small = { ...lake, polygon: pond, silhouette: silhouetteRings(pond), bays: [cove] };
    const ask = askOf({ where: { subAreaId: 'cove' }, lake: small });
    expect(focusForWhere(ask)?.bounds).toEqual({
      minLat: 44,
      maxLat: 44.01,
      minLng: -73,
      maxLng: -72.99,
    });
    expect(focusForWhere(askOf({ where: { sector: 'N' }, lake: small }))).toBeNull();
  });

  it('the spot already marked, at its size', () => {
    const where: Where = { point: { coord: { lat: 44.3, lng: -72.9 }, radiusMeters: 400 } };
    expect(draftForWhere(askOf({ where }))).toEqual(spot(44.3, -72.9, 400));
  });

  it('nothing, where the spot marked before is off the lake', () => {
    const where: Where = { point: { coord: { lat: 44.3, lng: -73.2 }, radiusMeters: 400 } };
    expect(draftForWhere(askOf({ where }))).toMatchObject({ coord: null, radiusMeters: 400 });
  });

  it('with nothing said yet, the whole lake and a plain ask', () => {
    const ask = askOf({ where: undefined });
    expect(focusForWhere(ask)).toBeNull();
    expect(whereAskWords(ask, draftForWhere(ask))).toBe('Tap the spot on the lake.');
  });
});

describe('what comes back', () => {
  it('the spot, by the landmark’s name, with the rest of the answer kept', () => {
    expect(whereFromDraft(askOf(), spot(44.21, -72.99, 200))).toEqual({
      extent: 'patches',
      point: {
        coord: { lat: 44.21, lng: -72.99 },
        radiusMeters: 200,
        name: 'Thompsons Point',
        landmarkId: 'lm1',
      },
    });
    expect(whereAskWords(askOf(), spot(44.21, -72.99))).toBe('Tap again to move it.');
  });

  it('a spot only made bigger keeps the name they gave it', () => {
    const point = { coord: { lat: 44.3, lng: -72.9 }, radiusMeters: 75, name: 'Bird Poop Rock' };
    const ask = askOf({ where: { point }, now: () => ({ point }) });
    expect(whereToKeep(ask, spot(44.3, -72.9, 400))).toEqual({
      point: { ...point, radiusMeters: 400 },
    });
  });

  it('goes onto what the sheet says by then: only the spot is the map’s', () => {
    const marked = spot(44.209, -72.999);
    const ask = askOf({ now: () => ({ ...named, words: 'off the red barn' }) });
    expect(whereToKeep(ask, marked)).toMatchObject({
      words: 'off the red barn',
      extent: 'patches',
      point: { name: 'Thompsons Point' },
    });
    // The landmark taken off meanwhile: the map asked for the water off it, and that's what was marked.
    expect(whereToKeep(askOf({ now: () => undefined }), marked)?.point?.name).toBe(
      'Thompsons Point',
    );
    expect(whereToKeep(askOf(), null)).toBeNull();
  });

  it('a spot marked too far off before is by its landmark again, nearer in', () => {
    const far: Where = { point: { coord: { lat: 44.4, lng: -72.9 }, radiusMeters: 75 } };
    const letGo = { name: 'Thompsons Point', from: landmarkPoint(POINT, 75) };
    const ask = askOf({ where: far, now: () => far, letGo });
    expect(whereAskWords(ask, spot(44.4, -72.9))).toContain('too far from Thompsons Point');
    expect(whereToKeep(ask, spot(44.209, -72.999))?.point?.name).toBe('Thompsons Point');
  });

  it('nothing until the water’s marked', () => {
    expect(whereFromDraft(askOf(), draftForWhere(askOf()))).toBeNull();
    expect(whereFromDraft(askOf(), null)).toBeNull();
    expect(offTheLake(askOf(), draftForWhere(askOf()))).toBe(false);
  });

  it('a spot too far off says it has lost the name', () => {
    const far = spot(44.4, -72.9);
    expect(whereFromDraft(askOf(), far)?.point?.name).toBeUndefined();
    expect(whereAskWords(askOf(), far)).toContain('too far from Thompsons Point');
  });

  it('one off the lake is no answer; one that just missed it is on its shore, and stays put there', () => {
    expect(offTheLake(askOf(), spot(44.4, -73.2))).toBe(true);
    const settled = onTheLake(askOf(), spot(44.4, -73.0003));
    expect(settled).not.toEqual(spot(44.4, -73.0003));
    expect(onTheLake(askOf(), settled)).toBe(settled);
    const empty = draftForWhere(askOf());
    expect(onTheLake(askOf(), empty)).toBe(empty);
  });

  it('a place that’s no hazard may be a landmark on land', () => {
    const { type: _, ...ask } = askOf();
    expect(offTheLake(ask, spot(44.2, -73.0012))).toBe(false);
    expect(offTheLake(askOf(), spot(44.2, -73.0012))).toBe(true);
  });
});

it('a mark’s sizes go past a hand-drawn hazard’s, and stop at the most a place may be', () => {
  let draft = spot(44.3, -72.9, 400);
  for (let i = 0; i < 5; i++) draft = resizeMark(draft, 1);
  expect(draft).toEqual(spot(44.3, -72.9, 2_000));
  expect(resizeMark(draft, -1)).toEqual(spot(44.3, -72.9, 1_200));
  const line: HazardDraft = { geometryKind: 'line', points: [], widthMeters: 10 } as never;
  expect(resizeMark(line, 1)).toBe(line);
});

it('the ask is left for the map, which takes it once', () => {
  const ask = askOf();
  askForWater(ask);
  expect(takeWhereAsk()).toBe(ask);
  expect(takeWhereAsk()).toBeNull();
});
