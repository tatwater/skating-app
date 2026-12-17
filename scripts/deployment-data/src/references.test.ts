import { ON_A_DROPPED_ROW, REFRESH_TABLES, SEED_TABLES } from '@skating/convex/tableRulings';
import { describe, expect, test } from 'vitest';
import type { Row } from './json';
import {
  type At,
  canDrop,
  cleanRow,
  dependsOn,
  hitsOf,
  readOrder,
  referencesOf,
} from './references';
import { idOf } from './testing';

const B1 = idOf('waterBodies', 1);
const B2 = idOf('waterBodies', 2);
const B3 = idOf('waterBodies', 3);
const BAY3 = idOf('waterBodySubAreas', 3);
const L3 = idOf('bodyLandmarks', 3);
const dropped = new Map([
  ['waterBodies', new Set([B3])],
  ['waterBodySubAreas', new Set([BAY3])],
  ['bodyLandmarks', new Set([L3])],
]);

/** A row's hits, then the row as cleaned. */
function treat(table: string, row: Row, at: At = 'refresh') {
  const hits = hitsOf(table, row, dropped, at);
  const copy = structuredClone(row);
  if (hits.drop === null) cleanRow(table, copy, dropped, hits.clean, at);
  return { hits, row: copy };
}

describe('which references are judged', () => {
  test('every table is read after each table its drops depend on, and never depends on itself', () => {
    for (const [at, set] of [
      ['refresh', REFRESH_TABLES],
      ['seed', SEED_TABLES],
    ] as const) {
      const order = readOrder([...set].sort(), at);
      for (const t of order) {
        const deps = dependsOn(t, at);
        expect(deps, t).not.toContain(t);
        for (const d of deps)
          expect(order.indexOf(d), `${t} after ${d}`).toBeLessThan(order.indexOf(t));
      }
    }
  });

  test('a table reads for context only the tables its references point at', () => {
    // Every deep path of these points at waterBodies: the bays are never read for them.
    for (const t of ['bodyGeoFacts', 'bodyGeoLinks', 'corpusTasks']) {
      expect(readOrder([t], 'refresh'), t).toEqual(['waterBodies', t]);
    }
    expect(readOrder(['bodyNameLists'], 'refresh')).toEqual([
      'waterBodies',
      'waterBodySubAreas',
      'bodyLandmarks',
      'bodyNameLists',
    ]);
  });

  test('the cascade’s own fields are the cascade’s; a field with no treatment stops', () => {
    expect(referencesOf('putIns', 'refresh').map((r) => r.path)).toEqual([]);
    expect(referencesOf('waterBodies', 'refresh').find((r) => r.path === 'mergedIntoId')?.on).toBe(
      null,
    );
    expect(dependsOn('bodyLibraryCounts', 'refresh')).toEqual(['bodyLibraryRows']);
    expect(dependsOn('corpusTaskCounts', 'refresh')).toEqual(['corpusPlaceNames', 'corpusTasks']);
  });

  test('a table the write never drops from is never waited on', () => {
    expect(canDrop('parkingAreas', 'refresh')).toBe(false);
    expect(canDrop('adminAreas', 'seed')).toBe(false);
    expect(canDrop('putIns', 'refresh')).toBe(true);
    // A row rule on the seed alone drops nothing on a refresh.
    expect(canDrop('profiles', 'seed')).toBe(true);
    expect(canDrop('profiles', 'refresh')).toBe(false);
    // Every treated field names a table the write can drop from, or the treatment is dead.
    for (const key of Object.keys(ON_A_DROPPED_ROW)) {
      const table = key.split('.')[0] as string;
      expect(
        referencesOf(table, 'refresh').some((r) => r.key === key),
        key,
      ).toBe(true);
    }
  });
});

describe('what a reference to a dropped row does', () => {
  test('a row about a dropped row goes', () => {
    expect(treat('bodyGeoLinks', { waterBodyId: B1, neighborId: B3 }).hits.drop).toBe(
      'bodyGeoLinks.neighborId',
    );
    expect(treat('bodyGeoLinks', { waterBodyId: B1, neighborId: B2 }).hits).toEqual({
      drop: null,
      clean: [],
      stop: [],
    });
  });

  test('a list loses the entry, kept empty or removed as its writer leaves it', () => {
    const body = treat('waterBodies', {
      bayHolders: [
        { waterBodyId: B3, share: 0.6 },
        { waterBodyId: B2, share: 0.3 },
      ],
      duplicateCandidateIds: [B3],
      dedupEvidence: [{ otherId: B3, reason: 'create-overlap' }],
    });
    expect(body.hits.clean).toEqual([
      'waterBodies.bayHolders[].waterBodyId',
      'waterBodies.duplicateCandidateIds[]',
      'waterBodies.dedupEvidence[].otherId',
    ]);
    expect(body.row).toEqual({ bayHolders: [{ waterBodyId: B2, share: 0.3 }] });
    const facts = treat('bodyGeoFacts', { waterBodyId: B1, neighbors: [{ waterBodyId: B3 }] });
    expect(facts.row.neighbors).toEqual([]);
    const names = treat('bodyNameLists', {
      waterBodyId: B1,
      landmarks: [{ id: L3 }],
      bays: [{ id: BAY3 }],
    });
    expect(names.row).toEqual({ waterBodyId: B1, landmarks: [], bays: [] });
  });

  test('a place name loses a candidate and its label; an open one left with none goes', () => {
    const two = treat('corpusPlaceNames', {
      status: 'open',
      candidateBodyIds: [B3, B1],
      candidateLabels: ['gone', 'kept'],
    });
    expect(two.hits.drop).toBe(null);
    expect(two.row).toEqual({ status: 'open', candidateBodyIds: [B1], candidateLabels: ['kept'] });
    const open = treat('corpusPlaceNames', {
      status: 'open',
      candidateBodyIds: [B3],
      candidateLabels: ['gone'],
    });
    expect(open.hits.drop).toBe('corpusPlaceNames.candidateBodyIds[]');
    const placed = treat('corpusPlaceNames', {
      status: 'placed',
      candidateBodyIds: [B3],
      candidateLabels: ['gone'],
    });
    expect(placed.hits.drop).toBe(null);
    expect(placed.row).toEqual({ status: 'placed' });
  });

  test('a box about a dropped body goes whole, with the extent it copied', () => {
    const box = { minLat: 1, minLng: 2, maxLat: 3, maxLng: 4 };
    const queue = treat('bodyGeoMarkQueue', {
      all: [
        { ...box, skip: B3 },
        { ...box, skip: B1 },
      ],
    });
    expect(queue.row.all).toEqual([{ ...box, skip: B1 }]);
  });

  test('a field with no treatment is named, and nothing about it changes', () => {
    const merged = treat('waterBodies', { mergedIntoId: B3, duplicateCandidateIds: [B3, B2] });
    expect(merged.hits.stop).toEqual(['waterBodies.mergedIntoId']);
    expect(merged.row).toEqual({ mergedIntoId: B3, duplicateCandidateIds: [B2] });
    expect(
      treat('corpusPlaceNames', { status: 'placed', landmarkId: L3 }, 'seed').hits.stop,
    ).toEqual(['corpusPlaceNames.landmarkId']);
  });

  test('only a reference to clean is cleaned', () => {
    expect(() =>
      cleanRow('bodyGeoLinks', {}, dropped, ['bodyGeoLinks.neighborId'], 'seed'),
    ).toThrow("bodyGeoLinks.neighborId isn't a reference to clean");
  });
});
