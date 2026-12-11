import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The person route's half of following a record link (8.10): the sitting written into the person's
 * own address first (a replace, so Back lands on it), then the page the link names, its way back
 * returning to that sitting; and the sitting dropped once the operator closes the sheet.
 */

const navigate = vi.hoisted(() => vi.fn(async (_to: unknown) => {}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));

import { useRecordFollow } from './useRecordFollow';

const SITTING = {
  tab: 'standing' as const,
  kind: 'report' as const,
  selected: { targetType: 'report' as const, targetId: 'r1' },
};

beforeEach(() => navigate.mockClear());

describe('following a link', () => {
  it('keeps the sitting in place, then goes to the body with a way back to it', async () => {
    const { result } = renderHook(() => useRecordFollow('u1', { lane: 'suspended' }));
    await act(() =>
      result.current.onFollow({ sitting: SITTING, to: { kind: 'body', bodyId: 'b1' } }),
    );
    expect(navigate.mock.calls).toEqual([
      [
        {
          to: '.',
          search: { lane: 'suspended', record: 'standing.report.report.r1' },
          replace: true,
        },
      ],
      [
        {
          to: '/admin/body/b1',
          search: {
            from: '/admin/people/u1?lane=suspended&record=standing.report.report.r1',
          },
        },
      ],
    ]);
  });

  it('the Inbox carries the same way back', async () => {
    const { result } = renderHook(() => useRecordFollow('u1', {}));
    await act(() =>
      result.current.onFollow({ sitting: SITTING, to: { kind: 'inbox', flagId: 'f1' } }),
    );
    expect(navigate.mock.calls[1]?.[0]).toEqual({
      to: '/admin/inbox',
      search: { item: 'flag:f1', from: '/admin/people/u1?record=standing.report.report.r1' },
    });
  });

  it('another person carries none: their way back is the People list', async () => {
    const { result } = renderHook(() => useRecordFollow('u1', {}));
    await act(() =>
      result.current.onFollow({ sitting: SITTING, to: { kind: 'person', userId: 'u2' } }),
    );
    expect(navigate.mock.calls[1]?.[0]).toEqual({ to: '/admin/people/u2' });
  });
});

describe('closing the sheet', () => {
  it('drops a kept sitting, and keeps the list’s place', () => {
    const { result } = renderHook(() =>
      useRecordFollow('u1', { q: 'ana', record: 'standing.all.none' }),
    );
    result.current.onClosed();
    expect(navigate).toHaveBeenCalledWith({ to: '.', search: { q: 'ana' }, replace: true });
  });

  it('with none kept, goes nowhere', () => {
    const { result } = renderHook(() => useRecordFollow('u1', { q: 'ana' }));
    result.current.onClosed();
    expect(navigate).not.toHaveBeenCalled();
  });
});
