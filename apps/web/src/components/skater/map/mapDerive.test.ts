import { HAZARD_TYPES, hazardsToFeatureCollection, isPassageMarker } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  bayLabelAngle,
  bountyCountsByBody,
  buildLakeLabels,
  HAZARD_KEY_KIND,
  hazardMarksFrom,
  hazardRowTone,
  hazardsInView,
  hitProperty,
  isUnlistedWater,
  type LabelableBody,
  labelAnchor,
  labelAt,
  labelCountIds,
  markObstacle,
  mergeHazards,
  nearestBody,
  reportCountsByBody,
  skaterMapKeyKinds,
  TOUCH_SLOP,
  walkLabel,
  waterBetween,
  withBayAngles,
  withWalkLabels,
} from './mapDerive';

const square = (lng: number, lat: number, d = 0.01): GeoJSON.Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [lng, lat],
      [lng + d, lat],
      [lng + d, lat + d],
      [lng, lat + d],
      [lng, lat],
    ],
  ],
});

/** A map row as the labels read it: active, anchored on the water, unless the test says. */
const body = (over: Partial<LabelableBody> & { id: string }): LabelableBody => ({
  name: over.id,
  standing: 'active',
  anchor: { lat: 43, lng: -72 },
  ...over,
});

const now = Date.UTC(2027, 0, 16, 16);
const baseInputs = {
  favoriteIds: new Set<string>(),
  bountyCounts: new Map<string, number>(),
  reportCounts: new Map<string, { count: number; capped: boolean }>(),
  dimmedIds: new Set<string>(),
  focusId: null,
  showFavorites: true,
  now,
};

describe('labelAnchor', () => {
  it('is a map row’s anchor: the server’s cut of the same rule', () => {
    const anchor = { lat: 1, lng: 1 };
    expect(labelAnchor(body({ id: 'a', anchor }))).toBe(anchor);
  });

  it('reads a stored body (the focused lake) by that rule: interior point, never the shoreline centroid', () => {
    const interior = { lat: 1, lng: 1 };
    const rep = { lat: 2, lng: 2 };
    const centroid = { lat: 43, lng: -72 };
    expect(labelAnchor({ interiorPoint: interior, representativePoint: rep, centroid })).toBe(
      interior,
    );
    expect(labelAnchor({ representativePoint: rep, centroid })).toBe(rep);
    expect(labelAnchor({ centroid })).toBe(centroid);
  });
});

describe('bountyCountsByBody / reportCountsByBody', () => {
  it('counts each person’s ask as its own bounty', () => {
    const counts = bountyCountsByBody([
      { waterBodyId: 'a' },
      { waterBodyId: 'a' },
      { waterBodyId: 'b' },
    ]);
    expect([...counts]).toEqual([
      ['a', 2],
      ['b', 1],
    ]);
    expect(bountyCountsByBody(undefined).size).toBe(0);
  });

  it('keys the counts by asked body, and counts every author — a block hides nothing (D13)', () => {
    const counts = reportCountsByBody(
      {
        a: { count: 2, capped: false, newestSkateEndTime: 2 },
        b: { count: 5, capped: true, newestSkateEndTime: 3 },
        'not-asked': { count: 1, capped: false, newestSkateEndTime: 4 },
      },
      ['a', 'b', 'c'],
    );
    expect(counts?.get('a')).toEqual({ count: 2, capped: false, newestSkateEndTime: 2 });
    expect(counts?.get('b')?.capped).toBe(true);
    // Asked and answered with nothing: a real "none". Never asked: no entry, so no claim.
    expect(counts?.get('c')).toEqual({ count: 0, capped: false });
    expect(counts?.has('not-asked')).toBe(false);
    expect(reportCountsByBody(undefined, ['a'])).toBeUndefined();
  });
});

describe('buildLakeLabels', () => {
  it('labels named, unfocused bodies with their slug, star, bounties and dim', () => {
    const labels = buildLakeLabels(
      [
        body({ id: 'mascoma', name: 'Mascoma Lake', surfaceAreaSqM: 4.6e6 }),
        body({ id: 'crystal', name: 'Crystal Lake' }),
        body({ id: 'george', name: 'George Pond', standing: 'dormant' }),
        body({ id: 'unnamed', name: '' }),
      ],
      {
        ...baseInputs,
        favoriteIds: new Set(['mascoma']),
        bountyCounts: new Map([['crystal', 3]]),
        reportCounts: new Map([
          ['mascoma', { count: 1, capped: false, newestSkateEndTime: now - 1000 }],
          ['crystal', { count: 0, capped: false }],
        ]),
        dimmedIds: new Set(['crystal']),
        timeZone: 'America/New_York',
      },
    );
    expect(labels.map((l) => l.id)).toEqual(['mascoma', 'crystal', 'george']);
    expect(labels[0]).toMatchObject({ favorite: true, slug: '1 report · today', dim: false });
    expect(labels[1]).toMatchObject({ openBounties: 3, slug: 'No recent reports', dim: true });
    expect(labels[2]).toMatchObject({ inactive: true, slug: 'Inactive' });
  });

  it('labels a dormant and a removed lake Inactive, ranked under the active ones, favorite or not', () => {
    const labels = buildLakeLabels(
      [
        body({ id: 'removed', standing: 'removed', surfaceAreaSqM: 9e9 }),
        body({ id: 'dormant', standing: 'dormant', surfaceAreaSqM: 9e9 }),
        body({ id: 'small', surfaceAreaSqM: 1e3 }),
      ],
      { ...baseInputs, favoriteIds: new Set(['removed']) },
    );
    expect(labels.map((l) => [l.id, l.inactive, l.slug])).toEqual([
      ['small', false, null],
      ['removed', true, 'Inactive'],
      ['dormant', true, 'Inactive'],
    ]);
    // The star still draws on a favorite that went quiet; it lifts it over its peers, not over the
    // active water.
    expect(labels[1]?.favorite).toBe(true);
  });

  it('gives the focused lake no label: it is the view', () => {
    const labels = buildLakeLabels([body({ id: 'a' }), body({ id: 'b' })], {
      ...baseInputs,
      focusId: 'a',
    });
    expect(labels.map((l) => l.id)).toEqual(['b']);
  });

  it('draws no star, and lifts no rank, with the favorites layer off', () => {
    const labels = buildLakeLabels([body({ id: 'a' })], {
      ...baseInputs,
      favoriteIds: new Set(['a']),
      showFavorites: false,
    });
    expect(labels[0]?.favorite).toBe(false);
  });

  it('holds the slug back while the counts load, and for a body the read never asked about', () => {
    const loading = buildLakeLabels([body({ id: 'a' })], {
      ...baseInputs,
      reportCounts: undefined,
    });
    expect(loading[0]?.slug).toBeNull();
    const unasked = buildLakeLabels([body({ id: 'a' })], {
      ...baseInputs,
      reportCounts: new Map(),
    });
    expect(unasked[0]?.slug).toBeNull();
  });

  it('caps the set, best first, and orders ties by id', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 60 }), fc.integer({ min: 1, max: 30 }), (n, limit) => {
        const bodies = Array.from({ length: n }, (_, i) =>
          body({ id: `b${String(i).padStart(2, '0')}` }),
        );
        const labels = buildLakeLabels(bodies, { ...baseInputs, limit });
        expect(labels.length).toBe(Math.min(n, limit));
        labels.slice(1).forEach((b, i) => {
          const a = labels[i] as (typeof labels)[number];
          expect(a.priority > b.priority || (a.priority === b.priority && a.id < b.id)).toBe(true);
        });
      }),
    );
  });
});

describe('labelCountIds', () => {
  it('is the labeled set, sorted, so the read’s key is stable', () => {
    const ids = labelCountIds([body({ id: 'z' }), body({ id: 'a' }), body({ id: 'm', name: '' })], {
      favoriteIds: new Set(),
      bountyCounts: new Map(),
      dimmedIds: new Set(),
      focusId: null,
      showFavorites: true,
    });
    expect(ids).toEqual(['a', 'z']);
  });
});

describe('hazardMarksFrom', () => {
  it('puts one mark on each footprint, toned by kind', () => {
    const marks = hazardMarksFrom({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: square(-72, 43),
          properties: { hazardId: 'h1', hazardType: 'open_water', provisional: true },
        },
        {
          type: 'Feature',
          geometry: square(-72, 43),
          properties: { hazardId: 'h2', healing: true },
        },
        {
          type: 'Feature',
          geometry: square(-72, 43),
          properties: { hazardId: 'h3', passage: true },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [0, 0] },
          properties: { hazardId: 'pt' },
        },
        {
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [[]] },
          properties: { hazardId: 'broken' },
        },
      ],
    });
    expect(marks.map((m) => [m.id, m.tone, m.provisional, m.hazardType])).toEqual([
      ['h1', 'danger', true, 'open_water'],
      ['h2', 'healing', false, ''],
      ['h3', 'passage', false, ''],
    ]);
    expect(marks[0]?.lng).toBeGreaterThanOrEqual(-72);
    expect(marks[0]?.lng).toBeLessThanOrEqual(-71.99);
  });

  it('carries what a crossing’s last answer said of it, in its page’s words, and nothing for a danger', () => {
    const of = (properties: object) =>
      hazardMarksFrom({
        type: 'FeatureCollection',
        features: [{ type: 'Feature', geometry: square(-72, 43), properties }],
      })[0]?.answered;
    expect(of({ hazardId: 'x', hazardType: 'ridge_crossing', passage: true, dicey: true })).toBe(
      'Reported dicey',
    );
    expect(of({ hazardId: 'x', hazardType: 'ridge_crossing', passage: true, disputed: true })).toBe(
      'Disputed',
    );
    expect(of({ hazardId: 'h', hazardType: 'thin_ice', healing: true })).toBeUndefined();
  });

  it('never gives a crossing somebody has warned about the face of one nobody has, on any map', () => {
    for (const type of HAZARD_TYPES) {
      const faces = ['none', 'healing_unsafe', 'disputed'].map((healingState) =>
        hazardRowTone({ type, healingState }),
      );
      expect(faces, type).toEqual(
        isPassageMarker(type) ? ['passage', 'dicey', 'dicey'] : ['danger', 'healing', 'danger'],
      );
      // And the lake's map draws the row as the sheet's maps do.
      for (const [i, healingState] of (['none', 'healing_unsafe', 'disputed'] as const).entries()) {
        const drawn = hazardMarksFrom(
          hazardsToFeatureCollection([
            {
              _id: 'h',
              type,
              geometryKind: 'point_radius',
              geometry: { type: 'Point', coordinates: [-72, 43] },
              radiusMeters: 20,
              freshness: 'fresh',
              provisional: true,
              healingState,
            },
          ]),
        );
        expect(drawn[0]?.tone, `${type} ${healingState}`).toBe(faces[i]);
      }
    }
    expect(HAZARD_KEY_KIND.dicey).toBe('dicey');
  });

  it('carries who a mark stands for, its lake, its shape and its days, from the row it was drawn from', () => {
    const at = (id: string, over: object = {}) => ({
      type: 'Feature' as const,
      geometry: square(-72, 43),
      properties: { hazardId: id, hazardType: 'open_water', ...over },
    });
    const days = {
      type: 'open_water' as const,
      firstReportedAt: 1,
      createdAt: 2,
      lastConfirmedAt: 3,
      confirmCount: 0,
    };
    const [first, second] = hazardMarksFrom(
      { type: 'FeatureCollection', features: [at('a', { memberIds: ['a', 'x'] }), at('b')] },
      [{ _id: 'a', waterBodyId: 'mascoma', geometryKind: 'line', ...days }],
    );
    expect(first).toMatchObject({
      memberIds: ['a', 'x'],
      bodyId: 'mascoma',
      geometryKind: 'line',
      seen: days,
    });
    for (const key of ['memberIds', 'bodyId', 'seen']) expect(second).not.toHaveProperty(key);
  });

  it('boxes a mark with its halo and brackets', () => {
    expect(markObstacle(100, 50)).toEqual({ left: 84, top: 34, right: 116, bottom: 66 });
  });
});

describe('hazardsInView', () => {
  const square = (west: number, south: number, across: number): GeoJSON.Polygon => ({
    type: 'Polygon',
    coordinates: [
      [
        [west, south],
        [west + across, south],
        [west + across, south + across],
        [west, south + across],
        [west, south],
      ],
    ],
  });
  const shape = (hazardId: string, geometry: GeoJSON.Geometry): GeoJSON.Feature => ({
    type: 'Feature',
    properties: { hazardId },
    geometry,
  });
  const shapes = (...features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({
    type: 'FeatureCollection',
    features,
  });
  const mark = { id: 'h1', lng: 0.5, lat: 0.5 };
  const view = (minLng: number, minLat: number, across = 1) => ({
    minLng,
    minLat,
    maxLng: minLng + across,
    maxLat: minLat + across,
  });

  it('has one by its mark, or by any of the ice it was drawn over', () => {
    const drawn = shapes(shape('h1', square(0, 0, 1)));
    expect(hazardsInView([mark], shapes(), view(0, 0))).toBe(true);
    expect(hazardsInView([mark], drawn, view(0.9, 0.9))).toBe(true);
    expect(hazardsInView([mark], drawn, view(1.1, 1.1))).toBe(false);
    expect(hazardsInView([], drawn, view(0, 0))).toBe(false);
  });

  it('takes no other lake’s shape, nor the empty corner of a shape’s box', () => {
    expect(hazardsInView([mark], shapes(shape('h2', square(2, 2, 1))), view(2, 2))).toBe(false);
    const ell: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [3, 0],
          [3, 0.4],
          [0.4, 0.4],
          [0.4, 3],
          [0, 3],
          [0, 0],
        ],
      ],
    };
    const at = { id: 'h1', lng: 0.2, lat: 0.2 };
    expect(hazardsInView([at], shapes(shape('h1', ell)), view(1.5, 1.5))).toBe(false);
    expect(hazardsInView([at], shapes(shape('h1', ell)), view(1.5, 0.2))).toBe(true);
    const line = { type: 'LineString' as const, coordinates: [[1.5, 1.5]] };
    expect(hazardsInView([at], shapes(shape('h1', line)), view(1.5, 1.5))).toBe(false);
  });
});

describe('skaterMapKeyKinds', () => {
  it('keys nothing on a map that draws nothing', () => {
    expect(skaterMapKeyKinds({ putIns: false, hazards: [], tracks: false })).toEqual([]);
  });

  it('keys the put-ins, each hazard tone once, and a track', () => {
    expect(
      skaterMapKeyKinds({
        putIns: true,
        hazards: [{ tone: 'danger' }, { tone: 'passage' }, { tone: 'danger' }, { tone: 'healing' }],
        tracks: true,
        track: true,
      }),
    ).toEqual(['putIn', 'hazard', 'passage', 'healing', 'trackMarks', 'track']);
  });

  it('keys the community marks and one report’s own line apart (D488)', () => {
    expect(skaterMapKeyKinds({ putIns: false, hazards: [], tracks: true })).toEqual(['trackMarks']);
    expect(skaterMapKeyKinds({ putIns: false, hazards: [], tracks: false, track: true })).toEqual([
      'track',
    ]);
  });
});

describe('bayLabelAngle', () => {
  const strip = (dx: number, dy: number): GeoJSON.Polygon => ({
    type: 'Polygon',
    coordinates: [
      [
        [0, 0],
        [dx, dy],
        [dx + dy * 0.05, dy - dx * 0.05],
        [dy * 0.05, -dx * 0.05],
        [0, 0],
      ],
    ],
  });

  it('runs along an east–west strip flat, and turns with a rising one', () => {
    expect(Math.abs(bayLabelAngle(strip(1, 0)))).toBeLessThan(5);
    // A strip rising to the north-east reads up and to the right: a negative (counterclockwise) angle.
    expect(bayLabelAngle(strip(1, 1))).toBeLessThan(-30);
    expect(bayLabelAngle(strip(1, -1))).toBeGreaterThan(30);
  });

  it('never turns a name upside down', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1, max: 1, noNaN: true }),
        fc.double({ min: -1, max: 1, noNaN: true }),
        (dx, dy) => {
          const a = bayLabelAngle(strip(dx, dy));
          expect(a).toBeGreaterThanOrEqual(-90);
          expect(a).toBeLessThanOrEqual(90);
        },
      ),
    );
  });

  it('is flat for a shape with no long axis, or no shape at all', () => {
    expect(bayLabelAngle({ type: 'Point', coordinates: [0, 0] })).toBe(0);
    expect(bayLabelAngle({ type: 'Polygon', coordinates: [[[0, 0]]] })).toBe(0);
    expect(
      bayLabelAngle({
        type: 'MultiPolygon',
        coordinates: [square(0, 0, 1).coordinates],
      }),
    ).toBe(0);
  });

  it('stamps each bay label point with its bay’s angle', () => {
    const fc2 = withBayAngles({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: strip(1, 1), properties: { _id: 's' } },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [0, 0] },
          properties: { _id: 's', label: true },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [0, 0] },
          properties: { _id: 'x', label: true },
        },
      ],
    });
    expect(fc2.features[1]?.properties?.angle).toBe(bayLabelAngle(strip(1, 1)));
    expect(fc2.features[2]?.properties?.angle).toBe(0);
    expect(fc2.features[0]?.properties?.angle).toBeUndefined();
  });
});

describe('clicks', () => {
  it('reads basemap water with none of ours over it as unlisted', () => {
    expect(isUnlistedWater([{ source: 'protomaps', sourceLayer: 'water' }])).toBe(true);
    expect(isUnlistedWater([{ source: 'world', layerId: 'water' }])).toBe(true);
    expect(isUnlistedWater([{ source: 'water' }, { sourceLayer: 'water' }])).toBe(false);
    expect(isUnlistedWater([{ source: 'protomaps', sourceLayer: 'roads' }])).toBe(false);
    expect(isUnlistedWater([])).toBe(false);
  });

  it('finds the first string property', () => {
    expect(hitProperty([{ properties: { _id: 3 } }, { properties: { _id: 'b' } }], '_id')).toBe(
      'b',
    );
    expect(hitProperty([{ properties: null }], '_id')).toBeUndefined();
  });
});

describe('mergeHazards', () => {
  const h = (id: string, waterBodyId: string) => ({ id, waterBodyId });
  const around = [h('a1', 'mascoma'), h('c1', 'crystal'), h('s1', 'survivor')];

  it('draws every lake in view when no lake is open', () => {
    expect(mergeHazards(undefined, around, new Set()).map((x) => x.id)).toEqual(['a1', 'c1', 's1']);
  });

  it('takes the open lake’s own read, and never draws its viewport rows twice', () => {
    const own = [h('a1', 'mascoma'), h('a2', 'mascoma')];
    const ids = mergeHazards(own, around, new Set(['mascoma'])).map((x) => x.id);
    expect(ids).toEqual(['a1', 'a2', 'c1', 's1']);
  });

  it('lets the viewport rows stand in while the open lake’s read loads', () => {
    expect(mergeHazards(undefined, around, new Set(['mascoma'])).map((x) => x.id)).toEqual([
      'a1',
      'c1',
      's1',
    ]);
  });

  it('names the open lake both ways — the id it was opened by and its survivor', () => {
    const ids = mergeHazards([], around, new Set(['merged', 'survivor'])).map((x) => x.id);
    expect(ids).toEqual(['a1', 'c1']);
  });

  it('draws the open lake alone before the viewport answers', () => {
    expect(mergeHazards([h('a1', 'mascoma')], undefined, new Set(['mascoma']))).toHaveLength(1);
  });
});

describe('walkLabel', () => {
  it('says the walk as the page does, or nothing with no length to say', () => {
    expect(walkLabel(483)).toBe('0.3 mi on foot');
    expect(walkLabel(155)).toBe('500 ft on foot');
    expect(walkLabel(483, 'metric')).toBe('500 m on foot');
    expect(walkLabel(undefined)).toBeUndefined();
    expect(walkLabel(0)).toBeUndefined();
  });

  it('labels the walk lines that have a length, and leaves the rest as they were', () => {
    const line = (meters?: number): GeoJSON.Feature => ({
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [] },
      properties: meters === undefined ? {} : { meters },
    });
    const out = withWalkLabels({ type: 'FeatureCollection', features: [line(483), line()] });
    expect(out.features[0]?.properties?.walkLabel).toBe('0.3 mi on foot');
    expect(out.features[1]?.properties).toEqual({});
  });
});

describe('what a finger meant', () => {
  const place = (left: number, top: number) => ({
    anchor: { x: left - 20, y: top + 30 },
    mirrored: false,
    below: false,
    leaderEnd: { x: left, y: top },
    lockup: { left, top, right: left + 80, bottom: top + 16 },
    box: { left: left - 20, top, right: left + 80, bottom: top + 30 },
  });
  const placed = new Map([
    ['mascoma', place(100, 100)],
    ['crystal', place(100, 130)],
  ]);

  it('a label is pressed by its words, not by the box it keeps clear', () => {
    expect(labelAt(placed, { x: 150, y: 108 })).toBe('mascoma');
    // On the leader, inside the box and off the words.
    expect(labelAt(placed, { x: 90, y: 108 })).toBeUndefined();
  });

  it('beside two labels, the nearer one', () => {
    expect(labelAt(placed, { x: 150, y: 120 }, TOUCH_SLOP)).toBe('mascoma');
    expect(labelAt(placed, { x: 150, y: 126 }, TOUCH_SLOP)).toBe('crystal');
    expect(labelAt(placed, { x: 150, y: 60 }, TOUCH_SLOP)).toBeUndefined();
  });

  const pond = (id: unknown, x: number) => ({
    properties: { _id: id },
    geometry: {
      type: 'Polygon' as const,
      coordinates: [
        [
          [x, 0],
          [x + 10, 0],
          [x + 10, 10],
          [x, 10],
          [x, 0],
        ],
      ],
    },
  });
  const flat = ([x, y]: [number, number]) => ({ x, y });

  it('beside two ponds, the one whose shore is nearer', () => {
    const ponds = [pond('left', 0), pond('right', 40)];
    expect(nearestBody(ponds, flat, { x: 18, y: 5 })).toEqual({
      id: 'left',
      shore: { x: 10, y: 5 },
    });
    expect(nearestBody(ponds, flat, { x: 32, y: 5 })?.id).toBe('right');
    // The middle of a side, not only a corner.
    expect(nearestBody(ponds, flat, { x: 5, y: 10 + TOUCH_SLOP })?.id).toBe('left');
    expect(nearestBody(ponds, flat, { x: 5, y: 11 + TOUCH_SLOP })).toBeUndefined();
  });

  it('reads a lake in several pieces, and passes over what has no shore or no id', () => {
    const { geometry } = pond('x', 0);
    const many = {
      properties: { _id: 'many' },
      geometry: { type: 'MultiPolygon' as const, coordinates: [geometry.coordinates] },
    };
    const point = {
      properties: { _id: 'dot' },
      geometry: { type: 'Point' as const, coordinates: [12, 5] },
    };
    expect(nearestBody([point, pond(7, 11), many], flat, { x: 13, y: 5 })?.id).toBe('many');
  });

  it('is the same water only with water all the way to the shore', () => {
    const upTo = (edge: number) => (at: { x: number }) => at.x >= edge;
    expect(waterBetween({ x: 20, y: 5 }, { x: 10, y: 5 }, upTo(0))).toBe(true);
    // Land from 13 to 16.
    const strip = (at: { x: number }) => at.x < 13 || at.x > 16;
    expect(waterBetween({ x: 20, y: 5 }, { x: 10, y: 5 }, strip)).toBe(false);
    // On the shore itself there's no way between to look at.
    expect(waterBetween({ x: 10, y: 5 }, { x: 10, y: 5 }, () => false)).toBe(true);
  });
});
