import { describe, expect, it } from 'vitest';
import { type MapRowSource, mapRowFieldsOf, sameMapRow } from './mapRow';

const body: MapRowSource = {
  name: 'Mascoma Lake',
  type: 'lakePond',
  dedupStatus: 'clean',
  centroid: { lat: 43.65, lng: -72.12 },
  bbox: { minLat: 43.6, minLng: -72.2, maxLat: 43.7, maxLng: -72.0 },
};
const outline = { stamp: '12:x', coarseVertices: 8, fullVertices: 12 };

describe('mapRowFieldsOf', () => {
  it('cuts the label anchor down the fallback chain', () => {
    expect(mapRowFieldsOf(body, outline).anchor).toEqual(body.centroid);
    const rep = { lat: 43.66, lng: -72.1 };
    expect(mapRowFieldsOf({ ...body, representativePoint: rep }, outline).anchor).toEqual(rep);
    const interior = { lat: 43.67, lng: -72.11 };
    expect(
      mapRowFieldsOf({ ...body, representativePoint: rep, interiorPoint: interior }, outline)
        .anchor,
    ).toEqual(interior);
  });

  it('carries only whether a body is active, never why', () => {
    const removed = mapRowFieldsOf(
      { ...body, removedAt: 5, removalReason: 'landowner_request' },
      outline,
    );
    expect(removed.standing).toBe('removed');
    expect(JSON.stringify(removed)).not.toMatch(/landowner|removal|note|ByUserId/);
    const dormant = mapRowFieldsOf(
      { ...body, dormant: { since: 1, reason: 'moderator', note: 'Posted', byUserId: 'p1' } },
      outline,
    );
    expect(dormant.standing).toBe('dormant');
    expect(JSON.stringify(dormant)).not.toMatch(/Posted|p1|moderator/);
    const none = mapRowFieldsOf(
      { ...body, publicAccess: { verdict: 'none', decidedAt: 1 } },
      outline,
    );
    expect(none).toMatchObject({ standing: 'dormant', access: 'none' });
    expect(mapRowFieldsOf({ ...body, reviewStatus: 'pending' }, outline).standing).toBe('active');
    expect(mapRowFieldsOf({ ...body, dedupStatus: 'merged' }, outline).standing).toBe('removed');
  });

  it('leaves absent fields absent and copies the rest', () => {
    const row = mapRowFieldsOf(body, outline);
    expect(
      'surfaceAreaSqM' in row || 'maxDepthM' in row || 'states' in row || 'access' in row,
    ).toBe(false);
    const full = mapRowFieldsOf(
      {
        ...body,
        surfaceAreaSqM: 10,
        maxDepthM: 3,
        states: ['NH'],
        publicAccess: { verdict: 'open', decidedAt: 1 },
      },
      outline,
    );
    expect(full).toMatchObject({
      surfaceAreaSqM: 10,
      maxDepthM: 3,
      states: ['NH'],
      access: 'open',
    });
  });
});

describe('sameMapRow', () => {
  const row = mapRowFieldsOf({ ...body, states: ['NH', 'VT'], surfaceAreaSqM: 4 }, outline);
  it('holds for a reordered copy and fails on every field', () => {
    expect(sameMapRow(row, JSON.parse(JSON.stringify(row)))).toBe(true);
    const changes: Partial<typeof row>[] = [
      { name: 'x' },
      { type: 'reservoir' },
      { standing: 'dormant' },
      { access: 'none' },
      { anchor: { lat: 0, lng: 0 } },
      { centroid: { lat: 0, lng: 0 } },
      { surfaceAreaSqM: 5 },
      { maxDepthM: 1 },
      { states: ['NH'] },
      { states: ['NH', 'ME'] },
      { states: undefined },
      { bbox: { ...row.bbox, minLat: 0 } },
      { bbox: { ...row.bbox, minLng: 0 } },
      { bbox: { ...row.bbox, maxLat: 0 } },
      { bbox: { ...row.bbox, maxLng: 0 } },
      { stamp: 'y' },
      { coarseVertices: 1 },
      { fullVertices: 1 },
    ];
    for (const c of changes) expect(sameMapRow(row, { ...row, ...c })).toBe(false);
  });
});
