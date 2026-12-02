/**
 * **What the skater map's reads may say** (B01-3x). The map's old read (`listInViewport`) returned
 * whole body documents, moderator ids and notes among them, to anyone, signed in or not. Its
 * replacements answer through `returns` validators — and Convex refuses a result with a field its
 * validator doesn't name — so the validators are the whole of what each read can ever say. This pins
 * them to an explicit allow-list: a new field on a map row or an outline (a moderation note, who
 * removed a lake, why) fails here first, and has to be added on purpose, with the question "could a
 * signed-out visitor already see this drawn?" answered in the diff.
 */

import { describe, expect, test } from 'vitest';
import * as mapTiles from './mapTiles';
import * as favorites from './waterBodyFavorites';

interface ValidatorJson {
  type: string;
  value?: unknown;
}

/** Every field path a validator can produce: `a.b`, `rows[].name`; unions merged. */
function fieldPaths(node: ValidatorJson, at = '', out = new Set<string>()): Set<string> {
  if (node.type === 'object') {
    for (const [key, field] of Object.entries(
      node.value as Record<string, { fieldType: ValidatorJson }>,
    )) {
      const path = at === '' ? key : `${at}.${key}`;
      out.add(path);
      fieldPaths(field.fieldType, path, out);
    }
  } else if (node.type === 'array') {
    fieldPaths(node.value as ValidatorJson, `${at}[]`, out);
  } else if (node.type === 'union') {
    for (const member of node.value as ValidatorJson[]) fieldPaths(member, at, out);
  }
  return out;
}

/** A map row: what the map draws and the In view list shows, nothing about moderation. */
const ROW = [
  'id',
  'name',
  'type',
  'standing',
  'access',
  'anchor',
  'anchor.lat',
  'anchor.lng',
  'centroid',
  'centroid.lat',
  'centroid.lng',
  'surfaceAreaSqM',
  'maxDepthM',
  'states',
  'bbox',
  'bbox.minLat',
  'bbox.minLng',
  'bbox.maxLat',
  'bbox.maxLng',
  'stamp',
  'coarseVertices',
  'fullVertices',
];
const POLYGON = ['polygon', 'polygon.type', 'polygon.coordinates'];
const under = (prefix: string, paths: readonly string[]) => paths.map((p) => `${prefix}${p}`);

const ALLOWED: Record<string, { fn: unknown; paths: readonly string[] }> = {
  'mapTiles.mapTile': {
    fn: mapTiles.mapTile,
    paths: ['rows', ...under('rows[].', ROW), 'truncated'],
  },
  'mapTiles.mapOutlines': {
    fn: mapTiles.mapOutlines,
    paths: [
      'lod',
      'outlines',
      'outlines[].id',
      'outlines[].stamp',
      ...under('outlines[].', POLYGON),
      'alone',
      'alone[].id',
      'alone[].stamp',
    ],
  },
  'mapTiles.outline': { fn: mapTiles.outline, paths: ['status', 'stamp', ...POLYGON] },
  'waterBodyFavorites.mapRowsForUser': {
    fn: favorites.mapRowsForUser,
    paths: under('[].', ROW),
  },
};

describe('the map reads say only what the allow-list names', () => {
  for (const [name, { fn, paths }] of Object.entries(ALLOWED)) {
    test(name, () => {
      const exported = (fn as { exportReturns: () => string }).exportReturns();
      const validator = JSON.parse(exported) as ValidatorJson | null;
      // No validator would mean no limit at all on what it returns.
      expect(validator, `${name} declares no returns validator`).not.toBeNull();
      expect([...fieldPaths(validator as ValidatorJson)].sort()).toEqual([...paths].sort());
    });
  }

  test('the walk sees a nested field it was not told about', () => {
    const probe: ValidatorJson = {
      type: 'array',
      value: {
        type: 'object',
        value: {
          id: { fieldType: { type: 'string' } },
          moderation: {
            fieldType: { type: 'object', value: { note: { fieldType: { type: 'string' } } } },
          },
        },
      },
    };
    expect([...fieldPaths(probe)].sort()).toEqual(['[].id', '[].moderation', '[].moderation.note']);
  });
});
