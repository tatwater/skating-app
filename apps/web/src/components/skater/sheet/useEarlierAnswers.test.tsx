import { renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { convexReact, fakes, resetFakes } from '../testMocks';

vi.mock('convex/react', () => convexReact);
const { useEarlierAnswers } = await import('./useEarlierAnswers');

const ids = (n: number) => Array.from({ length: n }, (_, i) => `h${i}`);
const said = (hazardId: string) => ({ hazardId, verdict: 'still_there' as const, at: 1 });
type Args = { hazardIds: string[] };

beforeEach(() => resetFakes());

it('asks about a lake with many in as many questions as the server reads whole', () => {
  fakes.queries.set('hazardAnswers:mine', (args: unknown) =>
    (args as Args).hazardIds.filter((id) => id === 'h3' || id === 'h111').map(said),
  );
  const { result } = renderHook(() => useEarlierAnswers(ids(120)));
  const asked = fakes.calls.map((call) => (call.args as Args).hazardIds);
  expect(asked.slice(0, 3).map((some) => some.length)).toEqual([50, 50, 20]);
  expect(new Set(asked.flat())).toEqual(new Set(ids(120)));
  expect(result.current.size).toBe(120);
  expect(result.current.get('h111')).toMatchObject({ verdict: 'still_there', at: 1 });
  expect(result.current.get('h4')).toBeNull();
  expect(fakes.unstableQueries).toBe(0);
});

it('tells one it hasn’t asked about yet from one with nothing said, and keeps what it knew', () => {
  fakes.queries.set('hazardAnswers:mine', [said('h0')]);
  const { result, rerender } = renderHook(({ n }) => useEarlierAnswers(ids(n)), {
    initialProps: { n: 2 },
  });
  fakes.queries.set('hazardAnswers:mine', undefined);
  rerender({ n: 3 });
  expect(result.current.get('h0')).toMatchObject({ verdict: 'still_there' });
  expect(result.current.get('h1')).toBeNull();
  expect(result.current.has('h2')).toBe(false);
  fakes.queries.set('hazardAnswers:mine', []);
  rerender({ n: 3 });
  expect(result.current.has('h2')).toBe(true);
  // Taken back somewhere else, there's nothing said of it any more.
  expect(result.current.get('h0')).toBeNull();
});

it('holds up nothing for an answer that isn’t to be had, or for nobody signed in', () => {
  fakes.queries.set('hazardAnswers:mine', new Error('no'));
  expect(renderHook(() => useEarlierAnswers(['h0'])).result.current.get('h0')).toBeNull();
  fakes.isAuthenticated = false;
  expect(renderHook(() => useEarlierAnswers(['h0'])).result.current.size).toBe(0);
});
