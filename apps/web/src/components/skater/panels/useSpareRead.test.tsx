import { api } from '@skating/convex/api';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakes, resetFakes } from '../testMocks';
import { convexWithActions } from './panelTestMocks';
import { answerOf, useSpareRead } from './useSpareRead';

vi.mock('convex/react', () => convexWithActions);

const args = () => ({ waterBodyId: 'w1' as never });

describe('a read the page is whole without', () => {
  beforeEach(resetFakes);

  it('is what the server says, nothing while it’s read, and an error where it can’t be', () => {
    const { result, rerender } = renderHook(() => useSpareRead(api.landmarks.listForBody, args()));
    expect(result.current).toBeUndefined();
    const refused = new Error('no such function');
    fakes.queries.set('landmarks:listForBody', refused);
    rerender();
    expect(result.current).toBe(refused);
    expect(answerOf(result.current)).toBeUndefined();
    fakes.queries.set('landmarks:listForBody', []);
    rerender();
    expect(answerOf(result.current)).toEqual([]);
    // The same question in a new object each time is asked once.
    expect(fakes.unstableQueries).toBe(0);
  });

  it('isn’t asked until there’s something to ask', () => {
    const { result } = renderHook(() => useSpareRead(api.landmarks.listForBody, 'skip'));
    expect(result.current).toBeUndefined();
    expect(fakes.calls).toEqual([]);
  });
});
