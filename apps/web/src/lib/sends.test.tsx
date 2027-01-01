import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { anythingSending, sending, useSending } from './sends';

function held() {
  let land = () => {};
  let refuse = (_: Error) => {};
  const answer = new Promise<void>((resolve, reject) => {
    land = resolve;
    refuse = reject;
  });
  return { answer, land, refuse };
}

describe('what somebody has sent', () => {
  it('waits until each one is answered, and a refusal is an answer', async () => {
    const [first, second] = [held(), held()];
    const { result } = renderHook(() => useSending('rating:report:1'));
    expect([result.current, anythingSending()]).toEqual([false, false]);
    let sent: Promise<void>[] = [];
    act(() => {
      sent = [sending('rating:report:1', first.answer), sending('rating:report:1', second.answer)];
    });
    expect([result.current, anythingSending()]).toEqual([true, true]);
    await act(async () => {
      first.land();
      await sent[0];
    });
    expect(result.current).toBe(true);
    await act(async () => {
      second.refuse(new Error('no'));
      await expect(sent[1]).rejects.toThrow('no');
    });
    expect([result.current, anythingSending()]).toEqual([false, false]);
  });

  it('is told apart by what it was', async () => {
    const one = held();
    const { result } = renderHook(() => useSending('rating:report:2'));
    const sent = sending('rating:report:1', one.answer);
    expect([result.current, anythingSending()]).toEqual([false, true]);
    one.land();
    await sent;
  });
});
