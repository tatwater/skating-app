import type { ConvexCaller } from '@skating/run-log';
import { expect, test, vi } from 'vitest';
import { addRows, BATCH, describeLoaded, lakeFinder, readKnown } from './deployment';
import { staffRowOf } from './row';
import { readList } from './testList';

/** A deployment that answers each function in turn from what it's given. */
function answering(answers: Record<string, unknown[]>) {
  const call = vi.fn((fn: string, _args: unknown) => answers[fn]?.shift());
  return { call: call as unknown as ConvexCaller, calls: call.mock.calls };
}

test('reads every page of the cameras here and of the ones deleted', () => {
  const { call, calls } = answering({
    'lakeCamsLoad:listCameras': [
      { cameras: [{ key: 'a' }], cursor: 'next', isDone: false },
      { cameras: [{ sourceKey: 'b' }], cursor: 'end', isDone: true },
    ],
    'lakeCamsLoad:listGone': [{ gone: [{ key: 'c' }], cursor: 'end', isDone: true }],
  });
  expect(readKnown(call)).toEqual({
    here: [{ key: 'a' }, { sourceKey: 'b' }],
    gone: [{ key: 'c' }],
  });
  expect(calls.map(([, args]) => args)).toEqual([{}, { cursor: 'next' }, {}]);
});

test('finds a lake by its point and its name, and asks once a lake', () => {
  const near = { lat: 44.5, lng: -72.4 };
  const { call, calls } = answering({
    'waterBodies:resolveBodyForCoord': [
      { waterBodyId: 'h', name: 'Hardwick Lake' },
      { waterBodyId: 'x', name: 'Mill Pond' },
      { waterBodyId: 'y', name: '' },
      null,
    ],
  });
  const find = lakeFinder(call);
  const lake = { name: 'Hardwick Lake', state: 'VT', near };
  expect(find(lake)).toEqual({ id: 'h' });
  expect(find(lake)).toEqual({ id: 'h' });
  expect(calls).toEqual([['waterBodies:resolveBodyForCoord', { coord: near, bufferMeters: 0 }]]);
  const named = (name: string) => find({ name, state: 'VT', near });
  expect(named('A')).toEqual({ why: 'the lake there is Mill Pond, not A (VT)' });
  expect(named('B')).toEqual({ why: 'the lake there is unnamed, not B (VT)' });
  expect(named('C')).toEqual({ why: 'no lake where the list says C (VT) is' });
});

test('adds in batches the server takes, and names each refusal', () => {
  const row = staffRowOf(readList().notGoingIn[0] as never);
  const { call, calls } = answering({
    'lakeCamsLoad:addMissing': [
      [{ key: 'a', did: 'added' }],
      [
        { key: 'b', did: 'refused', why: 'Too many.' },
        { key: 'c', did: 'refused' },
        { key: 'd', did: 'gone' },
      ],
    ],
  });
  const done = addRows(call, Array(BATCH + 1).fill(row));
  expect(calls.map(([, args]) => (args as { cameras: unknown[] }).cameras.length)).toEqual([
    BATCH,
    1,
  ]);
  expect(describeLoaded(done)).toEqual([
    '1 added, 0 already there, 1 deleted by staff, 2 refused',
    '  b: Too many.',
    '  c: no reason given',
  ]);
});
