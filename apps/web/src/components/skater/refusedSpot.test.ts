import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ toast: vi.fn(), close: vi.fn() }));
vi.mock('@/components/kit/toast', () => ({ toast: h.toast, toastManager: { close: h.close } }));

import { forgetRefusedSpot, sayRefusedSpot } from './refusedSpot';

beforeEach(() => {
  forgetRefusedSpot();
  h.toast.mockReset().mockReturnValueOnce('t1').mockReturnValueOnce('t2');
  h.close.mockReset();
});

describe('a spot the map can’t take', () => {
  it('is said once, and taken back by the next tap', () => {
    sayRefusedSpot('That’s off the lake.');
    expect(h.toast).toHaveBeenCalledWith({ title: 'That’s off the lake.' });
    forgetRefusedSpot();
    forgetRefusedSpot();
    expect(h.close.mock.calls).toEqual([['t1']]);
  });

  it('refused again, says it afresh rather than twice', () => {
    sayRefusedSpot('That’s off the lake.');
    sayRefusedSpot('That’s off the lake.');
    expect(h.close.mock.calls).toEqual([['t1']]);
    forgetRefusedSpot();
    expect(h.close).toHaveBeenLastCalledWith('t2');
  });
});
