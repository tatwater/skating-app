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
  treatmentOf,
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
function treat(table: string, row: Row, at: At = 'refresh', cleanAtSeed = false) {
  const hits = hitsOf(table, row, dropped, at, cleanAtSeed);
  const copy = structuredClone(row);
  const lost = hits.drop === null ? cleanRow(table, copy, dropped, hits.clean, at) : new Map();
  return { hits, row: copy, lost };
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

  test('the cascade’s own fields are the cascade’s; a refresh-only treatment stops the seed', () => {
    expect(referencesOf('putIns', 'refresh').map((r) => r.path)).toEqual([]);
    const merged = referencesOf('waterBodies', 'seed').find((r) => r.path === 'mergedIntoId');
    expect(merged && treatmentOf(merged, 'refresh')?.treat).toBe('drop');
    expect(merged && treatmentOf(merged, 'seed')).toBe(null);
    expect(merged && treatmentOf(merged, 'seed', true)?.treat).toBe('drop');
    expect(dependsOn('bodyLibraryCounts', 'refresh')).toEqual(['bodyLibraryRows']);
    expect(dependsOn('corpusTaskCounts', 'refresh')).toEqual(['corpusPlaceNames', 'corpusTasks']);
  });

  test('no row on production can stop a refresh for good: every reference it judges is treated', () => {
    const untreated = [...REFRESH_TABLES].flatMap((t) =>
      referencesOf(t, 'refresh').flatMap((r) => (treatmentOf(r, 'refresh') ? [] : [r.key])),
    );
    expect(untreated).toEqual([]);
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
      dedupStatus: 'near_certain',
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
    // Left with no partner, the body is unflagged as clearDuplicateFlag leaves it.
    expect(body.row).toEqual({
      dedupStatus: 'clean',
      bayHolders: [{ waterBodyId: B2, share: 0.3 }],
    });
    expect([...body.lost]).toEqual([
      ['waterBodies.bayHolders[].waterBodyId', 1],
      ['waterBodies.duplicateCandidateIds[]', 1],
      ['waterBodies.dedupEvidence[].otherId', 1],
    ]);
    // A merged body stays merged; one with a partner left keeps its flag.
    expect(
      treat('waterBodies', { dedupStatus: 'merged', duplicateCandidateIds: [B3] }).row,
    ).toEqual({ dedupStatus: 'merged' });
    expect(
      treat('waterBodies', { dedupStatus: 'near_certain', duplicateCandidateIds: [B3, B2] }).row,
    ).toEqual({ dedupStatus: 'near_certain', duplicateCandidateIds: [B2] });
    const facts = treat('bodyGeoFacts', { waterBodyId: B1, neighbors: [{ waterBodyId: B3 }] });
    expect(facts.row.neighbors).toEqual([]);
    const names = treat('bodyNameLists', {
      waterBodyId: B1,
      landmarks: [{ id: L3 }],
      bays: [{ id: BAY3 }],
    });
    expect(names.row).toEqual({ waterBodyId: B1, landmarks: [], bays: [] });
  });

  test('a place name loses a candidate and its label; left with none, both go and the row stays', () => {
    const two = treat('corpusPlaceNames', {
      status: 'open',
      candidateBodyIds: [B3, B1],
      candidateLabels: ['gone', 'kept'],
    });
    expect(two.hits.drop).toBe(null);
    expect(two.row).toEqual({ status: 'open', candidateBodyIds: [B1], candidateLabels: ['kept'] });
    for (const status of ['open', 'placed']) {
      const none = treat('corpusPlaceNames', {
        status,
        candidateBodyIds: [B3],
        candidateLabels: ['gone'],
      });
      expect(none.hits.drop).toBe(null);
      expect(none.row).toEqual({ status });
    }
  });

  test('a list inside objects and lists loses its entries wherever the path reaches, counted', () => {
    const season = treat('imageryIngestSeasons', {
      sentinels: [{ waterBodyId: B3 }, { waterBodyId: B2 }],
      opening: { sentinels: [{ waterBodyId: B3 }] },
      imageryNudgeSites: [{ waterBodyId: B1 }],
      winter: { frozen: [{ waterBodyId: B3 }], of: 4 },
      emailQueue: [
        {
          email: {
            sentinels: [{ waterBodyId: B3 }],
            sites: [{ waterBodyId: B3 }, { waterBodyId: B1 }],
          },
        },
        { email: { frozen: [{ waterBodyId: B3 }] } },
      ],
    });
    expect(season.hits.drop).toBe(null);
    expect(season.row).toEqual({
      sentinels: [{ waterBodyId: B2 }],
      opening: { sentinels: [] },
      imageryNudgeSites: [{ waterBodyId: B1 }],
      // The counts beside a list stay as recorded.
      winter: { frozen: [], of: 4 },
      emailQueue: [
        { email: { sentinels: [], sites: [{ waterBodyId: B1 }] } },
        { email: { frozen: [] } },
      ],
    });
    expect(Object.fromEntries(season.lost)).toEqual({
      'imageryIngestSeasons.sentinels[].waterBodyId': 1,
      'imageryIngestSeasons.opening.sentinels[].waterBodyId': 1,
      'imageryIngestSeasons.winter.frozen[].waterBodyId': 1,
      'imageryIngestSeasons.emailQueue[].email.sentinels[].waterBodyId': 1,
      'imageryIngestSeasons.emailQueue[].email.sites[].waterBodyId': 1,
      'imageryIngestSeasons.emailQueue[].email.frozen[].waterBodyId': 1,
    });
    const roster = treat('seasonWatchSettings', {
      sentinels: [{ waterBodyId: B3 }],
      pinned: [{ waterBodyId: B3 }, { waterBodyId: B2 }],
    });
    expect(roster.row).toEqual({ sentinels: [], pinned: [{ waterBodyId: B2 }] });
    const pages = treat('rolloverDormantPages', {
      entries: [{ waterBodyId: B3, name: 'gone', states: ['VT'] }],
    });
    expect(pages.row).toEqual({ entries: [] });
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

  test('at the seed a refresh-only treatment is a stop, named, and nothing about it changes', () => {
    const merged = treat(
      'waterBodies',
      { mergedIntoId: B3, duplicateCandidateIds: [B3, B2] },
      'seed',
    );
    expect(merged.hits.stop).toEqual(['waterBodies.mergedIntoId']);
    expect(merged.row).toEqual({ mergedIntoId: B3, duplicateCandidateIds: [B2] });
    expect(
      treat('corpusPlaceNames', { status: 'placed', landmarkId: L3 }, 'seed').hits.stop,
    ).toEqual(['corpusPlaceNames.landmarkId']);
    // On a refresh, and at the seed when told to, the row goes.
    expect(treat('waterBodies', { mergedIntoId: B3 }).hits.drop).toBe('waterBodies.mergedIntoId');
    expect(
      treat('corpusPlaceNames', { status: 'placed', landmarkId: L3 }, 'seed', true).hits.drop,
    ).toBe('corpusPlaceNames.landmarkId');
  });

  test('only a reference to clean is cleaned', () => {
    expect(() =>
      cleanRow('bodyGeoLinks', {}, dropped, ['bodyGeoLinks.neighborId'], 'seed'),
    ).toThrow("bodyGeoLinks.neighborId isn't a reference to clean");
  });
});
