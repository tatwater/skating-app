/**
 * The Orphan bays rule's pure halves (B01-7b): what a fold's child carries (names, upstream ids, the
 * landmark's point), which bay a lake already holds as the orphan's own (D323), *Not a bay*'s
 * argument, the floor's words, and the frame's order with a capability the viewer half holds. The
 * rule against real bodies and the writes is `corpusBays.test.ts`.
 */

import { BAY_FLOOR_SHARE, polygonBBox, surfaceAreaSqM } from '@skating/core';
import type { Polygon } from 'geojson';
import { describe, expect, test, vi } from 'vitest';
import type { Doc, Id } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import {
  alreadyClassed,
  BESIDE_NOT_INSIDE,
  bayChildArgs,
  belowFloor,
  DOESNT_TOUCH,
  existingBayOf,
  holdRefusal,
  landmarkChildArgs,
  NOT_A_BAY_PICK,
  notABayClassRefusal,
  orphanLandmarkIds,
  orphanLandmarkPoint,
  orphanNames,
  STILL_A_BAY,
} from './bays';
import { bayVerbFrameRefusal } from './baysFrame';

/** The capability the next frame call refuses (`null`: none), as a viewer half-granted would. */
const refusing = vi.hoisted(() => ({ capability: null as string | null }));
vi.mock('../inboxRules', async (importOriginal) => {
  const real = await importOriginal<typeof import('../inboxRules')>();
  return {
    ...real,
    capabilityRefusal: (viewer: never, capability: string) =>
      refusing.capability === capability
        ? `Lacks ${capability}`
        : real.capabilityRefusal(viewer, capability as never),
  };
});

function box(minLng: number, minLat: number, maxLng: number, maxLat: number): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [minLng, minLat],
        [maxLng, minLat],
        [maxLng, maxLat],
        [minLng, maxLat],
        [minLng, minLat],
      ],
    ],
  };
}

const LAKE = box(-72, 44, -71.98, 44.02);
const BAY = box(-71.985, 44.005, -71.975, 44.01);

function body(polygon: Polygon, extra: Partial<Doc<'waterBodies'>> = {}): Doc<'waterBodies'> {
  return {
    _id: `wb${polygon.coordinates[0]?.[0]?.[0]}` as Id<'waterBodies'>,
    _creationTime: 0,
    name: 'Hebron Bay',
    searchText: 'Hebron Bay',
    type: 'bay',
    source: 'osm',
    polygon,
    bbox: polygonBBox(polygon),
    centroid: { lat: 0, lng: 0 },
    surfaceAreaSqM: surfaceAreaSqM(polygon),
    dedupStatus: 'clean',
    createdAt: 0,
    ...extra,
  } as Doc<'waterBodies'>;
}

function subArea(name: string, polygon: Polygon, extra: Partial<Doc<'waterBodySubAreas'>> = {}) {
  return {
    _id: `sa-${name}` as Id<'waterBodySubAreas'>,
    _creationTime: 0,
    waterBodyId: 'lake' as Id<'waterBodies'>,
    name,
    searchText: name,
    polygon,
    bbox: polygonBBox(polygon),
    centroid: { lat: 0, lng: 0 },
    surfaceAreaSqM: surfaceAreaSqM(polygon),
    displayScore: 0,
    minVisibleZoom: 0,
    createdByUserId: 'p' as Id<'profiles'>,
    createdAt: 0,
    updatedAt: 0,
    ...extra,
  } as Doc<'waterBodySubAreas'>;
}

describe('what the child carries', () => {
  const bay = body(BAY, {
    moderatorAliases: ['Hebron Cove', 'hebron bay'],
    nameClaims: [
      { source: 'osm', value: 'Hebron Bay' },
      { source: 'nhd', value: '  Hebron   Inlet ' },
      { source: 'gnis', value: '' },
    ],
    osmId: 'way/12',
    gnisId: '1459987',
  });
  const lake = body(LAKE, { name: 'Newfound Lake', type: 'lakePond' });

  test('every name the orphan goes by, the shown one first, each once', () => {
    expect(orphanNames(bay)).toEqual(['Hebron Bay', 'Hebron Cove', 'Hebron   Inlet']);
    expect(orphanNames(body(BAY, { name: '' }))).toEqual([]);
  });

  test('its landmark ids in the landmark runs’ form; NHD and 3DHP name no landmark', () => {
    expect(orphanLandmarkIds(bay)).toEqual(['osm:way/12', 'gnis:1459987']);
    expect(orphanLandmarkIds(body(BAY, { nhdId: 'n1', threeDhpId: 't1' }))).toEqual([]);
  });

  test('the landmark sits at the stored interior point while the lake holds it, else inside the clip', () => {
    const inLake = { lat: 44.0075, lng: -71.982 };
    expect(orphanLandmarkPoint(body(BAY, { interiorPoint: inLake }), lake)).toEqual(inLake);
    // The stored point lies on the bay's far half: a point inside the part the lake holds instead.
    const far = orphanLandmarkPoint(
      body(BAY, { interiorPoint: { lat: 44.0075, lng: -71.977 } }),
      lake,
    );
    expect(far.lng).toBeLessThan(-71.98);
    expect(far.lng).toBeGreaterThan(-71.985);
    // None of it in the lake (an orphan that only touches it, D329): the point on the lake's shore
    // nearest the bay's own point — on the lake, never out on the orphan's water.
    const beside = body(box(-71.98, 44.006, -71.975, 44.008), {
      interiorPoint: { lat: 44.007, lng: -71.9775 },
    });
    const onShore = orphanLandmarkPoint(beside, lake);
    expect(onShore.lng).toBeCloseTo(-71.98, 6);
    expect(onShore.lat).toBeCloseTo(44.007, 6);
    // Without an interior point, the representative point is the one snapped.
    const apart = body(box(-71.9, 44.0, -71.89, 44.01), {
      interiorPoint: undefined,
      representativePoint: { lat: 44.012, lng: -71.895 },
    });
    expect(orphanLandmarkPoint(apart, lake)).toEqual({
      lat: expect.closeTo(44.012, 6),
      lng: expect.closeTo(-71.98, 6),
    });
  });

  test('how much of the bay each fold needs (D329): a bay inside its lake; a landmark, a lake it touches', () => {
    // Make a bay: the floor, and a lake it only touches told so in its own words.
    expect(holdRefusal('makeBay', { share: 0.5, touching: true })).toBeNull();
    expect(holdRefusal('makeBay', { share: 0.1, touching: true })).toBe(belowFloor(0.1));
    expect(holdRefusal('makeBay', { share: 0, touching: true })).toBe(BESIDE_NOT_INSIDE);
    expect(holdRefusal('makeBay', { share: 0, touching: false })).toBe(belowFloor(0));
    // Demote: any share, or a shore within touching; a lake farther off doesn't reach it.
    expect(holdRefusal('bayToLandmark', { share: 0.1, touching: true })).toBeNull();
    expect(holdRefusal('bayToLandmark', { share: 0, touching: true })).toBeNull();
    expect(holdRefusal('bayToLandmark', { share: 0, touching: false })).toBe(DOESNT_TOUCH);
  });

  test('the sub-area keeps the floor, says it is a fold, and names the task', () => {
    const taskId = 'task1' as Id<'corpusTasks'>;
    expect(bayChildArgs(bay, lake, taskId)).toMatchObject({
      waterBodyId: lake._id,
      name: 'Hebron Bay',
      aliases: ['Hebron Cove', 'Hebron   Inlet'],
      minRetainedFraction: BAY_FLOOR_SHARE,
      via: 'fold',
      metadata: { taskId, foldOf: bay._id },
    });
    expect(landmarkChildArgs(bay, lake, taskId)).toMatchObject({
      kind: 'bay',
      externalIds: ['osm:way/12', 'gnis:1459987'],
      metadata: { taskId, foldOf: bay._id },
    });
    // An unnamed orphan gives the child no name: its own write refuses it.
    expect(bayChildArgs(body(BAY, { name: '' }), lake, taskId).name).toBe('');
    expect(landmarkChildArgs(body(BAY, { name: '' }), lake, taskId).name).toBe('');
  });
});

describe('existingBayOf (D323)', () => {
  const bay = body(BAY, { moderatorAliases: ['Hebron Cove'] });

  test('a live bay answering to one of the orphan’s names, whatever its outline', () => {
    const named = subArea('Hebron Cove', box(-71.999, 44.0, -71.995, 44.002));
    const over = subArea('East Arm', box(-71.99, 44.004, -71.98, 44.011));
    expect(existingBayOf(bay, [over, named])?._id).toBe(named._id);
  });

  test('else the one overlapping it most, past the bar; never a removed bay or a mere neighbor', () => {
    const most = subArea('East Arm', box(-71.99, 44.004, -71.98, 44.011));
    const less = subArea('Inner Arm', box(-71.983, 44.009, -71.981, 44.012));
    const neighbor = subArea('North Arm', box(-71.99, 44.0101, -71.98, 44.02));
    const removed = subArea('Hebron Bay', box(-71.99, 44.004, -71.98, 44.011), { removedAt: 1 });
    expect(existingBayOf(bay, [less, most, neighbor, removed])?._id).toBe(most._id);
    expect(existingBayOf(bay, [neighbor, removed])).toBeNull();
  });
});

describe('the words', () => {
  test('Not a bay refuses the class it has, or bay, in words that fit the body (Co39)', () => {
    const bay = body(BAY);
    const unclassified = body(BAY, { type: 'unclassified' });
    const cases: [
      ReturnType<typeof body>,
      Parameters<typeof notABayClassRefusal>[1],
      string | null,
    ][] = [
      [bay, 'bay', STILL_A_BAY],
      [bay, 'wetland', null],
      // The import's unnamed orphan is unclassified (*Water*): never told it's a bay.
      [unclassified, 'unclassified', alreadyClassed('unclassified')],
      [unclassified, 'bay', NOT_A_BAY_PICK],
      [unclassified, 'lakePond', null],
    ];
    for (const [b, cls, want] of cases) expect(notABayClassRefusal(b, cls)).toBe(want);
    expect(alreadyClassed('unclassified')).toBe(
      'It’s already classed as Water; pick the class it is instead.',
    );
  });

  test('the floor says the share it would keep, and the quarter', () => {
    expect(belowFloor(0.123)).toBe(
      'Only 12% of the bay lies inside it, and a bay keeps at least 25% inside its lake.',
    );
  });
});

describe('the frame', () => {
  const ctx = { db: { get: async () => null } } as unknown as QueryCtx;
  const viewer = { _id: 'p1', role: 'moderator' } as Doc<'profiles'>;
  const task = { lane: 'orphanBays', status: 'open' } as Doc<'corpusTasks'>;
  const bay = body(BAY);

  test('names the first capability the viewer lacks, each of a fold’s two', async () => {
    refusing.capability = 'corpus.duplicates';
    expect(await bayVerbFrameRefusal(ctx, viewer, task, bay, 'makeBay')).toBe(
      'Lacks corpus.duplicates',
    );
    refusing.capability = 'body.shape';
    expect(await bayVerbFrameRefusal(ctx, viewer, task, bay, 'makeBay')).toBe('Lacks body.shape');
    refusing.capability = 'body.places';
    expect(await bayVerbFrameRefusal(ctx, viewer, task, bay, 'bayToLandmark')).toBe(
      'Lacks body.places',
    );
    // The fold into an existing bay asks the merge's alone.
    expect(await bayVerbFrameRefusal(ctx, viewer, task, bay, 'foldIntoBay')).toBeNull();
    refusing.capability = null;
  });

  test('another lane’s task, and a bay gone, merged or removed, in the rule’s words', async () => {
    expect(
      await bayVerbFrameRefusal(ctx, viewer, { ...task, lane: 'duplicates' }, bay, 'makeBay'),
    ).toBe('This task isn’t an orphan bay.');
    expect(await bayVerbFrameRefusal(ctx, viewer, task, null, 'makeBay')).toBe(
      'This body no longer exists.',
    );
    expect(
      await bayVerbFrameRefusal(ctx, viewer, task, body(BAY, { removedAt: 1 }), 'makeBay'),
    ).toBe('This body was removed, so its questions went with it.');
  });
});
