import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetBodyOutlinesForTests, useBodyOutlines } from '@/lib/bodyOutlines';
import { lakeZones, resetLakeZonesForTests } from '@/lib/lakeZones';
import { convexReact, fakes, resetFakes } from '../testMocks';

vi.mock('convex/react', () => convexReact);

const { useSheetBody } = await import('./useSheetBody');

const POLY = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [-72.2, 43.6],
      [-72.1, 43.6],
      [-72.1, 43.7],
      [-72.2, 43.7],
      [-72.2, 43.6],
    ],
  ],
};

const BAY_BOX = { minLat: 43.6, minLng: -72.2, maxLat: 43.7, maxLng: -72.1 };
const NARROWS = {
  id: 'lm1',
  name: 'The narrows',
  kind: 'cove',
  point: { lat: 43.64, lng: -72.14 },
  minZoom: 12,
  prominence: 3,
};

/** What the lake's map calls the spot a report marks. */
const NORTH = 'North side launch';

function answerAll() {
  fakes.queries.set('waterBodies:get', {
    available: true,
    body: {
      name: 'Mascoma Lake',
      polygon: POLY,
      interiorPoint: { lat: 43.65, lng: -72.15 },
      states: ['NH'],
    },
  });
  fakes.queries.set('waterBodies:timeZone', 'America/New_York');
  fakes.queries.set('waterBodies:placeOf', {
    towns: ['Enfield', 'Lebanon'],
    counties: ['Grafton County'],
  });
  fakes.queries.set('subAreas:listForBody', [
    {
      _id: 'north',
      name: 'Mascoma North',
      polygon: POLY,
      bbox: BAY_BOX,
      centroid: { lat: 43.66, lng: -72.15 },
    },
    { _id: 'gone', name: 'Old bay', removed: true },
  ]);
  fakes.queries.set('accessPoints:accessForBody', {
    putIns: [
      { id: 'p1', coord: { lat: 43.61, lng: -72.19 }, name: 'Town beach' },
      { id: 'p2', coord: { lat: 43.62, lng: -72.18 } },
    ],
    parking: [{ id: 'l1', coord: { lat: 43.6, lng: -72.2 }, called: 'Parking lot' }],
  });
  fakes.queries.set('putIns:listForBody', [
    { coord: { lat: 43.61, lng: -72.19 }, source: 'osm' },
    {
      coord: { lat: 43.7, lng: -72.15 },
      source: 'derived',
      cluster: true,
      called: NORTH,
      reportCount: 1,
    },
  ]);
  fakes.queries.set('landmarks:listForBody', [NARROWS]);
  fakes.queries.set('hazards:listForBody', [
    {
      _id: 'h1',
      status: 'active',
      type: 'open_water',
      geometryKind: 'point',
      geometry: { type: 'Point', coordinates: [-72.15, 43.65] },
      radiusMeters: 30,
      bbox: [-72.16, 43.64, -72.14, 43.66],
      createdByUserId: 'user_9',
    },
    {
      _id: 'h2',
      status: 'active',
      type: 'pressure_ridge',
      geometryKind: 'line',
      geometry: { type: 'LineString', coordinates: [] },
      bufferMeters: 5,
      clippedFootprint: { type: 'Polygon', coordinates: [] },
      bbox: [0, 0, 0, 0],
      healingState: 'healing_unsafe',
    },
    { _id: 'h3', status: 'resolved', type: 'thin_ice', geometryKind: 'point', bbox: [0, 0, 0, 0] },
  ]);
  fakes.queries.set('reports:recentCardsForBodies', [{ reportId: 'r1' }]);
}

beforeEach(() => {
  resetFakes();
  resetBodyOutlinesForTests();
  resetLakeZonesForTests();
});

describe('useSheetBody', () => {
  it('is loading until its bays, launches, landmarks and hazards are all in, and no longer than that', () => {
    const loading = () => renderHook(() => useSheetBody('b1')).result.current?.loading;
    answerAll();
    fakes.queries.set('reports:recentCardsForBodies', undefined);
    expect(loading()).toBeUndefined();
    for (const name of [
      'waterBodies:get',
      'subAreas:listForBody',
      'accessPoints:accessForBody',
      'putIns:listForBody',
      'landmarks:listForBody',
      'hazards:listForBody',
    ]) {
      const had = fakes.queries.get(name);
      fakes.queries.set(name, undefined);
      expect(loading()).toBe(true);
      fakes.queries.set(name, had);
    }
    // No such lake: there is nothing on its way.
    fakes.queries.set('waterBodies:get', null);
    expect(loading()).toBeUndefined();
  });

  it('says when its hazards haven’t been read, on their way or not, so an empty list isn’t none', () => {
    const unread = () => renderHook(() => useSheetBody('b1')).result.current?.hazardsUnread;
    answerAll();
    expect(unread()).toBeUndefined();
    const had = fakes.queries.get('hazards:listForBody');
    fakes.queries.set('hazards:listForBody', undefined);
    expect(unread()).toBe(true);
    fakes.queries.set('hazards:listForBody', had);
    fakes.queries.set('waterBodies:get', new Error('no'));
    expect(unread()).toBe(true);
  });

  it('keeps the dock a report says it got on at, and never offers its author’s own spot as a launch', () => {
    answerAll();
    const dock = {
      id: 'dock',
      coord: { lat: 43.6101, lng: -72.19 },
      name: 'Town beach',
      sameAs: 'p1',
    };
    const access = fakes.queries.get('accessPoints:accessForBody') as { putIns: object[] };
    fakes.queries.set('accessPoints:accessForBody', {
      ...access,
      putIns: [...access.putIns, dock],
    });
    const body = (said?: Parameters<typeof useSheetBody>[2]) =>
      renderHook(() => useSheetBody('b1', undefined, said)).result.current;
    expect(body()?.putIns.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(body({ putInId: 'dock' })?.putIns.map((p) => p.id)).toEqual(['dock', 'p2']);
    expect(body()?.spots?.map((p) => p.name)).toContain(NORTH);
    expect(body({ own: { lat: 43.7, lng: -72.15 } })?.spots?.map((p) => p.name)).not.toContain(
      NORTH,
    );
  });

  it('carries how many launches the answer left out', () => {
    answerAll();
    const leftOut = () => renderHook(() => useSheetBody('b1')).result.current?.leftOut;
    expect(leftOut()).toBe(0);
    const access = fakes.queries.get('accessPoints:accessForBody') as object;
    fakes.queries.set('accessPoints:accessForBody', { ...access, leftOut: 75 });
    expect(leftOut()).toBe(75);
  });

  it('keeps the launch a report says it got on at where the answer had no room for it, as the map calls it', () => {
    answerAll();
    const access = fakes.queries.get('accessPoints:accessForBody') as object;
    fakes.queries.set('accessPoints:accessForBody', { ...access, leftOut: 75 });
    fakes.queries.set('putIns:listForBody', [
      { id: 'far', coord: { lat: 43.69, lng: -72.11 }, source: 'osm', called: 'East side launch' },
    ]);
    const body = (putInId?: string) =>
      renderHook(() => useSheetBody('b1', undefined, { putInId })).result.current;
    expect(body('far')?.putIns.at(-1)).toMatchObject({ id: 'far', name: 'East side launch' });
    expect(body('far')?.leftOut).toBe(74);
    expect(body('p1')?.putIns).toHaveLength(2);
    expect(body()?.leftOut).toBe(75);
  });

  it('is null for a sheet with no lake yet, and asks nothing', () => {
    const { result } = renderHook(() => useSheetBody(undefined));
    expect(result.current).toBeNull();
    expect(fakes.calls).toEqual([]);
  });

  it('gathers the lake: outline, live bays, launches and lots named, live hazards only', () => {
    answerAll();
    const { result } = renderHook(() => useSheetBody('mascoma'));
    const body = result.current;
    expect(body).not.toBeNull();
    if (body === null) return;
    expect(body.name).toBe('Mascoma Lake');
    expect(body.place).toEqual({ where: 'Enfield and Lebanon', states: 'NH' });
    expect(body.polygon).toEqual(POLY);
    expect(body.frame).not.toBeNull();
    expect(body.silhouette?.origin).toEqual(body.frame?.origin);
    expect(body.bays).toEqual([
      { id: 'north', name: 'Mascoma North', bbox: BAY_BOX, polygon: POLY },
    ]);
    // Named on the map too, as points: the removed one isn't, and no outline comes with them.
    expect(body.places?.bays.features.map((f) => [f.geometry.type, f.properties?.name])).toEqual([
      ['Point', 'Mascoma North'],
    ]);
    expect(body.places?.landmarks.features.map((f) => f.properties?.name)).toEqual(['The narrows']);
    expect(body.landmarks).toEqual([NARROWS]);
    expect(body.putIns.map((p) => p.name)).toEqual(['Town beach', 'Launch']);
    // What the map marks from reports, and a lot at the shore, are places to get on and no launch (D745).
    expect(body.spots?.map((p) => [p.name, p.kind])).toEqual([
      [NORTH, 'putIn'],
      ['By the parking lot', 'putIn'],
    ]);
    expect(body.parking).toEqual([
      { id: 'l1', coord: { lat: 43.6, lng: -72.2 }, name: 'Parking lot', kind: 'parking' },
    ]);
    // A resolved hazard is not one the tick-through asks about.
    expect(body.hazards.map((h) => h.id)).toEqual(['h1', 'h2']);
    expect(body.hazards[0]).toMatchObject({
      label: 'open water',
      createdByUserId: 'user_9',
      shape: { radiusMeters: 30 },
    });
    expect(body.hazards[1]).toMatchObject({ label: 'pressure ridge', shape: { bufferMeters: 5 } });
    // What was last said of it rides along, for the face the map gives it; only that one carries it.
    expect(body.hazards[1]?.healingState).toBe('healing_unsafe');
    expect(body.hazards[0]).not.toHaveProperty('healingState');
    expect(body.hazards[1]?.clippedFootprint).toBeDefined();
    expect(body.recentCards).toEqual([{ reportId: 'r1' }]);
    expect(body.sunAt(Date.UTC(2027, 0, 16, 17))).not.toBeNull();
    // The outline is recorded for the photo pool's location rules.
    expect(renderHook(() => useBodyOutlines()).result.current.mascoma).toEqual(POLY);
    // And the lake's own zone, for a photo's zone-less capture time (D478).
    expect(lakeZones()).toEqual({ mascoma: 'America/New_York' });
  });

  it('leaves out the hazard that’s being drawn again, its mark and what it covers', () => {
    answerAll();
    const { result } = renderHook(() => useSheetBody('mascoma', 'h1'));
    expect(result.current?.hazards.map((h) => h.id)).toEqual(['h2']);
    const all = renderHook(() => useSheetBody('mascoma')).result.current;
    expect(result.current?.hazardShapes?.features.length).toBeLessThan(
      all?.hazardShapes?.features.length ?? 0,
    );
  });

  it('a hazard going up, or the lake read again, isn’t a new outline to frame', () => {
    answerAll();
    const { result, rerender } = renderHook(() => useSheetBody('mascoma'));
    const before = result.current;
    fakes.queries.set('hazards:listForBody', []);
    fakes.queries.set('waterBodies:get', structuredClone(fakes.queries.get('waterBodies:get')));
    rerender();
    expect(result.current?.hazards).toEqual([]);
    expect(result.current?.silhouette).toBe(before?.silhouette);
    expect(result.current?.polygon).toBe(before?.polygon);
    const wider = structuredClone(fakes.queries.get('waterBodies:get')) as {
      body: { polygon: { coordinates: number[][][] } };
    };
    for (const p of wider.body.polygon.coordinates[0] ?? []) p[1] = (p[1] as number) + 0.01;
    fakes.queries.set('waterBodies:get', wider);
    rerender();
    expect(result.current?.silhouette).not.toBe(before?.silhouette);
  });

  it('asks only for the lake until the server knows it, and holds an empty one for an id it refuses', () => {
    answerAll();
    for (const answer of [new Error('ArgumentValidationError'), null, undefined]) {
      fakes.calls = [];
      fakes.queries.set('waterBodies:get', answer);
      const { result } = renderHook(() => useSheetBody('nonsense'));
      expect(result.current).toMatchObject({ name: '', polygon: null, hazards: [], putIns: [] });
      expect(new Set(fakes.calls.map((c) => c.name))).toEqual(new Set(['waterBodies:get']));
    }
  });

  it('holds an empty lake while the queries load or the lake is unavailable', () => {
    fakes.queries.set('waterBodies:get', { available: false });
    const { result } = renderHook(() => useSheetBody('mascoma'));
    expect(result.current).toMatchObject({
      waterBodyId: 'mascoma',
      name: '',
      polygon: null,
      silhouette: null,
      frame: null,
      bays: [],
      landmarks: [],
      putIns: [],
      parking: [],
      hazards: [],
      recentCards: [],
    });
    // No outline and no centroid: no sun to compute.
    expect(result.current?.sunAt(Date.UTC(2027, 0, 16, 17))).toBeNull();
    expect(renderHook(() => useBodyOutlines()).result.current.mascoma).toBeUndefined();
    expect(lakeZones()).toEqual({});
  });
});
