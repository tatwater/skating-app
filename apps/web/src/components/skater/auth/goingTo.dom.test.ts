import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberReturnPath } from '../../../lib/returnPath';
import { useGoingTo } from './goingTo';

const m = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('convex/react', () => ({ useConvex: () => m }));

describe('useGoingTo', () => {
  beforeEach(() => {
    sessionStorage.clear();
    m.query.mockReset();
  });

  it('asks for a report’s lake and then names it', async () => {
    rememberReturnPath('/report/r1', null);
    m.query.mockResolvedValue('Joe’s Pond');
    const { result } = renderHook(() => useGoingTo());
    expect(result.current).toEqual({ kind: 'report' });
    await waitFor(() => expect(result.current).toEqual({ kind: 'report', lake: 'Joe’s Pond' }));
    expect(m.query).toHaveBeenCalledExactlyOnceWith(expect.anything(), { reportId: 'r1' });
  });

  it.each([
    ['a report nobody may read', () => m.query.mockResolvedValue(null)],
    ['a call that fails', () => m.query.mockRejectedValue(new Error('offline'))],
    [
      'a call that fails at once',
      () =>
        m.query.mockImplementation(() => {
          throw new Error('no such function');
        }),
    ],
    ['an answer from some other server', () => m.query.mockResolvedValue(undefined)],
  ])('says what it says for a mistyped link: %s', async (_, answer) => {
    rememberReturnPath('/report/r1', null);
    answer();
    const { result } = renderHook(() => useGoingTo());
    await waitFor(() => expect(m.query).toHaveBeenCalled());
    await Promise.resolve();
    expect(result.current).toEqual({ kind: 'report' });
  });

  it('asks nothing about anything else, nor for nobody', () => {
    rememberReturnPath('/hazard/h1', null);
    expect(renderHook(() => useGoingTo()).result.current).toEqual({ kind: 'hazard' });
    sessionStorage.clear();
    expect(renderHook(() => useGoingTo()).result.current).toBeNull();
    expect(m.query).not.toHaveBeenCalled();
  });
});
