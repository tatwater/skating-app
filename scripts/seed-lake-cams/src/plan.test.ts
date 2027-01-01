import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { NO_APPLY, readArgs } from './args';
import { sourceIdentity } from './identity';
import { type CandidateBody, describePlan, findWaterBody, planLoad } from './plan';
import type { Camera, CameraList } from './types';

const list = JSON.parse(
  readFileSync(new URL('../cameras.json', import.meta.url), 'utf8'),
) as CameraList;
const camera = (key: string) => list.cameras.find((c) => c.key === key) as Camera;

/** One row for each lake on the list, except the two the corpus can't answer. */
const bodies: CandidateBody[] = [
  ...new Map(
    list.cameras.flatMap(({ waterBody: w }) =>
      w === null || w.name === 'Old Forge Pond' ? [] : [[`${w.name}|${w.state}`, w] as const],
    ),
  ),
].map(([id, w]) => ({
  _id: id,
  name: w.name,
  states: [w.state],
  bbox: {
    minLat: w.near.lat - 0.01,
    maxLat: w.near.lat + 0.01,
    minLng: w.near.lng - 0.01,
    maxLng: w.near.lng + 0.01,
  },
}));

describe('planLoad', () => {
  test('adds what has a lake, and holds what does not', () => {
    const plan = planLoad(list, bodies, []);
    expect(plan.create).toHaveLength(53);
    expect(plan.held.map((h) => h.camera.key)).toEqual([
      'old-forge-lakefront',
      'old-forge-lakefront-2',
      'inlet',
    ]);
    expect(describePlan(plan)).toContain('53 to add: 35 to show, 5 links, 13 off');
  });

  test('does nothing the second time', () => {
    const first = planLoad(list, bodies, []);
    const loaded = [
      ...first.create.map(({ camera: c }) => ({ key: c.key })),
      ...first.staffOnly.create.map((key) => ({ key })),
    ];
    const second = planLoad(list, bodies, loaded);
    expect(second.create).toEqual([]);
    expect(second.staffOnly.create).toEqual([]);
    expect(second.leave).toHaveLength(53);
  });

  test('leaves a camera staff added by hand alone, known by its source', () => {
    const mine = camera('morey-resort');
    const byHand = {
      source: {
        type: 'picture' as const,
        url: mine.source.type === 'picture' ? mine.source.url.replace('https', 'http') : '',
      },
    };
    const plan = planLoad(list, bodies, [
      byHand,
      { source: { type: 'page', url: 'https://x.example' } },
    ]);
    expect(plan.leave.map((c) => c.key)).toEqual(['morey-resort']);
  });
});

describe('findWaterBody', () => {
  const hardwick = camera('hardwick-vt14');
  const box = { minLat: 44.53, maxLat: 44.54, minLng: -72.38, maxLng: -72.37 };
  const row = { _id: 'a', name: 'Hardwick Lake', states: ['VT'], bbox: box };
  const small = { ...row, _id: 'b', bbox: { ...box, minLat: 44.514, maxLat: 44.516 } };

  test('picks the namesake that holds the point', () => {
    expect(findWaterBody(hardwick, [small, row])).toEqual({ id: 'a' });
  });
  test('gives a reason rather than a guess', () => {
    expect(findWaterBody(hardwick, [])).toEqual({ why: 'no row named Hardwick Lake (VT)' });
    expect(findWaterBody(hardwick, [small])).toHaveProperty(
      'why',
      expect.stringContaining('where the list says'),
    );
    expect(findWaterBody(hardwick, [{ ...row, bbox: undefined }])).toHaveProperty('why');
    expect(findWaterBody(hardwick, [row, { ...row, _id: 'c' }])).toHaveProperty(
      'why',
      expect.stringContaining('2 rows'),
    );
    expect(findWaterBody({ ...hardwick, waterBody: null }, [row])).toEqual({
      why: 'no water body named',
    });
  });
});

test('a source that does not single a camera out has no identity', () => {
  expect(sourceIdentity(camera('winnisquam-marine-1').source)).toBeNull();
  expect(sourceIdentity(camera('inlet').source)).toBeNull();
});

test('reads its arguments strictly', () => {
  expect(readArgs([])).toEqual({ ok: true, prod: false, corpus: undefined });
  expect(readArgs(['--prod'])).toMatchObject({ prod: true });
  expect(readArgs(['--corpus=b.ndjson'])).toMatchObject({ corpus: 'b.ndjson' });
  expect(readArgs(['--apply'])).toEqual({ ok: false, why: NO_APPLY });
  expect(readArgs(['--aply'])).toMatchObject({ ok: false });
  expect(readArgs(['--corpus=b', '--prod'])).toMatchObject({ ok: false });
});
