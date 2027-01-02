/**
 * The map's data layer reads tiles, favorites as map rows and outlines — never `listInViewport` nor
 * `listForUser` — and hands the drawing code rows plus an outline lookup (B01-3x). Convex is faked by
 * function name; the outline cache is the app's own, which under jsdom has no IndexedDB, so these also
 * run the map with no store at all.
 */

import { type BBox, type MapRow, mapTileId, mapTileKeys } from '@skating/core';
import { renderHook, waitFor } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const named = new Set<string>();
/** The reads really sent, by name: the ones not skipped. */
const asked = new Set<string>();
const results = new Map<string, unknown>();
const tileAnswers = new Map<string, { rows: MapRow[]; truncated: boolean }>();
const subscribedTiles = new Set<string>();

const square = {
  type: 'Polygon',
  coordinates: [
    [
      [-73.3, 44.4],
      [-73.1, 44.4],
      [-73.1, 44.6],
      [-73.3, 44.4],
    ],
  ],
};

vi.mock('convex/react', () => ({
  // Signed in: the gated reads (B07-2) ask at once.
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useMutation: () => async () => null,
  useQuery: (ref: unknown, args: unknown) => {
    const name = getFunctionName(ref as never);
    named.add(name);
    if (args === 'skip') return undefined;
    asked.add(name);
    return results.get(name);
  },
  useQueries: (record: Record<string, { query: unknown }>) => {
    subscribedTiles.clear();
    for (const [key, req] of Object.entries(record)) {
      named.add(getFunctionName(req.query as never));
      subscribedTiles.add(key);
    }
    return Object.fromEntries(Object.keys(record).map((k) => [k, tileAnswers.get(k)]));
  },
  useConvex: () => ({
    query: async (ref: unknown, args: { stamp?: string; tile?: unknown }) => {
      const name = getFunctionName(ref as never);
      named.add(name);
      if (name === 'mapTiles:mapOutlines') {
        const id = mapTileId(args.tile as never);
        return {
          lod: 'coarse',
          outlines: (tileAnswers.get(id)?.rows ?? []).map((r) => ({
            id: r.id,
            stamp: r.stamp,
            polygon: square,
          })),
          alone: [],
        };
      }
      return { status: 'ok', stamp: args.stamp, polygon: square };
    },
  }),
}));

const { useSkaterMapData } = await import('./useSkaterMapData');
const { exploreMapSpec, defineMapSpec, lakeMapSpec } = await import('./mapSpec');

function row(id: string, over: Partial<MapRow> = {}): MapRow {
  return {
    id,
    name: id,
    type: 'lakePond',
    standing: 'active',
    anchor: { lat: 44.5, lng: -73.2 },
    centroid: { lat: 44.5, lng: -73.21 },
    bbox: { minLat: 44.4, minLng: -73.3, maxLat: 44.6, maxLng: -73.1 },
    stamp: 's1',
    coarseVertices: 10,
    fullVertices: 40,
    ...over,
  };
}

const VIEW: BBox = { minLng: -73.4, minLat: 44.3, maxLng: -72.9, maxLat: 44.7 };
const NOW = Date.UTC(2026, 0, 15, 17);

beforeEach(() => {
  named.clear();
  asked.clear();
  results.clear();
  tileAnswers.clear();
  subscribedTiles.clear();
});

describe('useSkaterMapData', () => {
  it('draws the tiles and the favorites from rows and outlines, never the old viewport read', async () => {
    const [first, second] = mapTileKeys(VIEW, 10).map(mapTileId) as [string, string];
    tileAnswers.set(first, {
      rows: [row('champlain'), row('dormant', { standing: 'dormant' })],
      truncated: false,
    });
    tileAnswers.set(second, { rows: [], truncated: false });
    results.set('waterBodyFavorites:mapRowsForUser', [row('fav', { stamp: 's9' })]);
    results.set('contentFlags:myAccessFlags', []);

    const view = renderHook(() =>
      useSkaterMapData({ query: { viewport: VIEW, zoom: 10 }, spec: exploreMapSpec(), now: NOW }),
    );
    expect(view.result.current.rows?.map((r) => r.id).sort()).toEqual([
      'champlain',
      'dormant',
      'fav',
    ]);
    expect(view.result.current.lod).toBe('coarse');
    await waitFor(() => expect(view.result.current.water.features).toHaveLength(3));
    const props = view.result.current.water.features.map((f) => f.properties);
    expect(props.find((p) => p?._id === 'dormant')?.inactive).toBe(true);
    expect(view.result.current.outlineOf('fav', 's9', 'coarse')).toEqual(square);
    // The favorite star reads the favorites' map rows.
    expect(view.result.current.labels.find((l) => l.id === 'fav')?.favorite).toBe(true);
    expect(view.result.current.labels.find((l) => l.id === 'champlain')?.favorite).toBe(false);

    // Spelled in parts: a guard fails any app source that names the retired read.
    expect(named.has(['waterBodies', 'listInViewport'].join(':'))).toBe(false);
    expect(named.has('waterBodyFavorites:listForUser')).toBe(false);
    expect(named.has('mapTiles:mapTile')).toBe(true);
    expect(named.has('waterBodyFavorites:mapRowsForUser')).toBe(true);
  });

  it('holds no tile while the pane is hidden', () => {
    const hidden = defineMapSpec({ id: 'none', visible: false });
    const view = renderHook(() =>
      useSkaterMapData({ query: { viewport: VIEW, zoom: 10 }, spec: hidden, now: NOW }),
    );
    expect(subscribedTiles.size).toBe(0);
    expect(view.result.current.rows).toBeUndefined();
    expect(view.result.current.water.features).toHaveLength(0);
  });

  it('holds no tile once the region is off screen', () => {
    const away: BBox = { minLng: 10, minLat: 10, maxLng: 11, maxLat: 11 };
    const view = renderHook(() =>
      useSkaterMapData({ query: { viewport: away, zoom: 10 }, spec: exploreMapSpec(), now: NOW }),
    );
    expect(view.result.current.offscreen).toBe(true);
    expect(subscribedTiles.size).toBe(0);
  });
});

describe('the focused lake’s own reads', () => {
  const OWN = [
    'putIns:listForBody',
    'accessPoints:accessForBody',
    'landmarks:listForBody',
    'hazards:listForBody',
    'bodyFeatures:listForBody',
    'gpsActivities:listTracksForBody',
  ];
  const pin = {
    _id: 'h1',
    waterBodyId: 'w1',
    type: 'open_water',
    geometryKind: 'point_radius',
    geometry: { type: 'Point', coordinates: [-73.2, 44.5] },
    radiusMeters: 30,
    freshness: 'fresh',
    provisional: false,
  };
  const open = () =>
    renderHook(() =>
      useSkaterMapData({
        query: { viewport: VIEW, zoom: 12 },
        spec: lakeMapSpec('w1'),
        now: NOW,
      }),
    );

  it('wait for the lake, whose hazards the viewport draws meanwhile (D3)', () => {
    results.set('hazards:listInViewport', { hazards: [pin], truncated: false });
    const view = open();
    expect(asked.has('waterBodies:get')).toBe(true);
    for (const name of OWN) expect(asked.has(name), name).toBe(false);
    expect(view.result.current.hazardFeatures.features.length).toBeGreaterThan(0);

    results.set('waterBodies:get', {
      available: true,
      body: { ...row('w1'), _id: 'w1', polygon: square },
    });
    view.rerender();
    for (const name of OWN) expect(asked.has(name), name).toBe(true);
    // Asked and not yet answered: the pin still stands.
    expect(view.result.current.hazardFeatures.features.length).toBeGreaterThan(0);
  });

  it('mark a put-in as opening Getting there only where that has a card for it (D745)', () => {
    results.set('waterBodies:get', {
      available: true,
      body: { ...row('w1'), _id: 'w1', polygon: square, interiorPoint: { lat: 44.5, lng: -73.2 } },
    });
    results.set('subAreas:listForBody', []);
    const beach = { lat: 44.4, lng: -73.2 };
    results.set('landmarks:listForBody', [
      {
        _id: 'l1',
        name: 'Cummings Beach',
        kind: 'beach',
        point: beach,
        aliases: [],
        prominence: 1,
      },
    ]);
    results.set('putIns:listForBody', [
      { coord: beach, source: 'osm' },
      { coord: { lat: 44.5, lng: -73.1 }, source: 'derived', cluster: true },
    ]);
    results.set('accessPoints:accessForBody', { putIns: [{ coord: beach }], parking: [] });
    expect(open().result.current.putInMarks).toMatchObject([
      { name: 'Cummings Beach launch', opens: true },
      { name: 'East side launch', opens: false, fromReports: true },
    ]);
  });

  it('are never sent for a lake the link got wrong', () => {
    results.set('waterBodies:get', null);
    open();
    for (const name of OWN) expect(asked.has(name), name).toBe(false);
  });
});

describe("the Tracks layer's credit", () => {
  // A skate across the lake's water, an hour old.
  const skate = {
    path: {
      type: 'LineString',
      coordinates: [
        [-73.16, 44.41],
        [-73.13, 44.43],
        [-73.11, 44.45],
      ],
    },
    startTime: NOW - 3_600_000,
    clipped: false,
  };
  const focus = () => {
    results.set('waterBodies:get', {
      available: true,
      body: { ...row('w1'), _id: 'w1', polygon: square },
    });
  };
  const render = (spec = lakeMapSpec('w1')) =>
    renderHook(() => useSkaterMapData({ query: { viewport: VIEW, zoom: 12 }, spec, now: NOW }));

  it("names the makers among the layer's marks, and nothing about which mark", () => {
    focus();
    results.set('gpsActivities:listTracksForBody', { tracks: [skate], makers: ['garmin'] });
    const view = render();
    expect(view.result.current.trackFeatures.features.length).toBeGreaterThan(0);
    expect(view.result.current.trackCredit).toBe('Some tracks recorded on Garmin devices');
    for (const mark of view.result.current.trackFeatures.features) {
      expect(JSON.stringify(mark.properties)).not.toMatch(/garmin/i);
    }
  });

  it('is absent with no maker among them, with no marks, and with the layer off', () => {
    focus();
    results.set('gpsActivities:listTracksForBody', { tracks: [skate], makers: [] });
    expect(render().result.current.trackCredit).toBeNull();
    results.set('gpsActivities:listTracksForBody', { tracks: [], makers: ['garmin'] });
    expect(render().result.current.trackCredit).toBeNull();
    results.set('gpsActivities:listTracksForBody', { tracks: [skate], makers: ['garmin'] });
    const off = defineMapSpec({ ...lakeMapSpec('w1'), layers: { tracks: false } } as never);
    expect(render(off).result.current.trackCredit).toBeNull();
  });
});
