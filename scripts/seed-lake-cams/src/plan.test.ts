import { describe, expect, test } from 'vitest';
import { readArgs } from './args';
import {
  type CandidateBody,
  describePlan,
  type FoundLake,
  findWaterBody,
  type Known,
  planLoad,
} from './plan';
import { readList } from './testList';
import type { Camera } from './types';

const list = readList();
const camera = (key: string) => list.cameras.find((c) => c.key === key) as Camera;
const nothing: Known = { here: [], gone: [] };
const everyLake = ({ name }: { name: string }): FoundLake => ({ id: `id of ${name}` });
const keysOf = (rows: { row: { key: string } }[]) => rows.map(({ row }) => row.key);

describe('planLoad', () => {
  const first = planLoad(list, everyLake, nothing);

  test('adds what has a lake and what is kept for staff, and holds the rest', () => {
    expect(describePlan(first)).toEqual([
      '62 to add: 34 to show, 8 links, 13 off, 7 for staff only',
      '0 already there, left alone',
      '0 deleted by staff, not brought back',
      '2 held',
      '  inlet: The launch list does not name the lake.',
      "  new-england-road-cameras: stands for 29 cameras the list doesn't name one by one",
    ]);
  });

  test('does nothing the second time', () => {
    const second = planLoad(list, everyLake, {
      ...nothing,
      here: keysOf(first.create).map((key) => ({ key })),
    });
    expect(second.create).toEqual([]);
    expect(second.there).toEqual(keysOf(first.create));
  });

  test('never brings back a camera staff deleted', () => {
    const plan = planLoad(list, everyLake, { ...nothing, gone: [{ key: 'morey-resort' }] });
    expect(plan.gone).toEqual(['morey-resort']);
    expect(keysOf(plan.create)).not.toContain('morey-resort');
    expect(describePlan(plan)).toContain('1 deleted by staff, not brought back: morey-resort');
  });

  test('leaves a camera staff added by hand alone, known by its source', () => {
    const plan = planLoad(list, everyLake, {
      ...nothing,
      here: [{ sourceKey: 'oldforge.net/stillwater/webcam.jpg' }, {}],
    });
    expect(plan.there).toEqual(['stillwater-reservoir']);
  });

  test('knows a link by the picture it showed before', () => {
    const was = structuredClone(list);
    const inlet = was.cameras.find(
      (c) => c.source.type === 'page' && c.waterBody !== null,
    ) as Camera;
    Object.assign(inlet.source, { pictureWas: 'https://owner.example/cam.jpg' });
    const plan = planLoad(was, everyLake, {
      ...nothing,
      here: [{ sourceKey: 'owner.example/cam.jpg' }],
    });
    expect(plan.there).toEqual([inlet.key]);
    expect(planLoad(was, everyLake, nothing).create).toContainEqual({
      standing: inlet.standing,
      row: expect.objectContaining({
        key: inlet.key,
        source: { kind: 'link' },
        pictureWas: 'https://owner.example/cam.jpg',
      }),
    });
  });

  test('knows a camera whose lake is gone, and holds one whose lake was never there', () => {
    const noLake = (): FoundLake => ({ why: 'no lake' });
    const plan = planLoad(list, noLake, { ...nothing, here: [{ key: 'morey-resort' }] });
    expect(plan.there).toEqual(['morey-resort']);
    expect(plan.held).toContainEqual({ key: 'island-pond', why: 'no lake' });
    expect(keysOf(plan.create)).toHaveLength(7);
  });

  test('says so when a lake is unnamed with no reason', () => {
    const { missingWaterBody: _, ...inlet } = camera('inlet');
    const plan = planLoad({ cameras: [inlet], notGoingIn: [] }, everyLake, nothing);
    expect(plan.held).toEqual([{ key: 'inlet', why: 'no water body named' }]);
  });
});

describe('findWaterBody', () => {
  const hardwick = camera('hardwick-vt14').waterBody as NonNullable<Camera['waterBody']>;
  const box = { minLat: 44.53, maxLat: 44.54, minLng: -72.38, maxLng: -72.37 };
  const row: CandidateBody = { _id: 'a', name: 'Hardwick Lake', states: ['VT'], bbox: box };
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
  });
});

test('reads its arguments strictly, and writes only when told to', () => {
  const plain = { ok: true, apply: false, prod: false, corpus: undefined };
  expect(readArgs([])).toEqual(plain);
  expect(readArgs(['--prod'])).toEqual({ ...plain, prod: true });
  expect(readArgs(['--apply'])).toEqual({ ...plain, apply: true });
  expect(readArgs(['--apply', '--prod'])).toEqual({ ...plain, apply: true, prod: true });
  expect(readArgs(['--corpus=b.ndjson'])).toEqual({ ...plain, corpus: 'b.ndjson' });
  expect(readArgs(['--aply'])).toMatchObject({ ok: false });
  expect(readArgs(['--corpus=b', '--prod'])).toMatchObject({ ok: false });
  expect(readArgs(['--corpus=b', '--apply'])).toMatchObject({ ok: false });
});
