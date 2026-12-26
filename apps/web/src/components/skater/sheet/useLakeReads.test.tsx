import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { convexReact, fakes, resetFakes } from '../testMocks';

vi.mock('convex/react', () => convexReact);

import { isLake, isNoLake, type LakeRead, useLakeReads } from './useLakeReads';

const refusal = new Error(
  '[CONVEX Q(waterBodies:get)] Server Error ArgumentValidationError: Value…',
);
const unsaid = new Error('[CONVEX Q(waterBodies:get)] [Request ID: 1] Server Error');
const hidden: LakeRead = { available: false };

beforeEach(resetFakes);

describe('useLakeReads', () => {
  it('answers for each lake, a refused id as a value, on one subscription across renders', () => {
    fakes.queries.set('waterBodies:get', (a: unknown) =>
      (a as { waterBodyId: string }).waterBodyId === 'w1' ? hidden : refusal,
    );
    const { result, rerender } = renderHook(() => useLakeReads(['w1', 'nonsense']));
    rerender();
    expect(result.current).toEqual({ w1: hidden, nonsense: refusal });
    expect(fakes.unstableQueries).toBe(0);
  });
});

describe('what an answer says', () => {
  it('a lake, hidden or not, can be asked about; anything else can’t', () => {
    expect(isLake(hidden)).toBe(true);
    expect([undefined, null, refusal, unsaid].map(isLake)).toEqual([false, false, false, false]);
  });

  it('a written report leaves its lake only when the server says it is no lake', () => {
    expect(isNoLake(null, true)).toBe(true);
    expect(isNoLake(refusal, true)).toBe(true);
    expect(isNoLake(unsaid, true)).toBe(false);
    // Nothing answered yet, a dropped connection included.
    expect(isNoLake(undefined, true)).toBe(false);
    expect(isNoLake(hidden, true)).toBe(false);
  });

  it('an untouched one leaves it on any refusal, but not for want of an answer', () => {
    expect(isNoLake(unsaid, false)).toBe(true);
    expect(isNoLake(undefined, false)).toBe(false);
  });
});
