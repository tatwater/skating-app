import { MACHINERY_READ_CLOCK_MS, machineryReadClock } from '@skating/core';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useMachineryReadClock, usePacedRead, utcDayStart } from './readClock';

/**
 * **Machinery's read cadence** (the free plan): the clock a read is sent moves every ten minutes,
 * a day-keyed read's argument holds all day, and a paced read rests after each change.
 */

const NOW = Date.parse('2026-12-10T07:03:30Z');
const MIN = 60_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('the read clock', () => {
  it('moves at each ten-minute boundary: seven values over an idle hour, never sixty', () => {
    const { result } = renderHook(() => useMachineryReadClock());
    const seen = new Set<number>([result.current]);
    for (let m = 0; m < 60; m++) {
      act(() => {
        vi.advanceTimersByTime(MIN);
      });
      seen.add(result.current);
      expect(result.current).toBe(machineryReadClock(Date.now()));
    }
    expect(seen.size).toBe(7);
    expect([...seen].every((t) => t % MACHINERY_READ_CLOCK_MS === 0)).toBe(true);
  });

  it('a day-keyed read is sent the UTC day’s start, the same all day', () => {
    const day = utcDayStart(NOW);
    expect(day).toBe(Date.parse('2026-12-10T00:00:00Z'));
    expect(utcDayStart(Date.parse('2026-12-10T23:59:59.999Z'))).toBe(day);
    expect(utcDayStart(machineryReadClock(Date.parse('2026-12-11T00:04:00Z')))).toBe(
      day + 86_400_000,
    );
  });
});

describe('a paced read', () => {
  type M = { weighted: number };
  const same = (a: M, b: M) => a.weighted === b.weighted;

  it('keeps asking while its answer rests; after a change it rests a minute, then asks once', () => {
    const { result, rerender } = renderHook(
      ({ answer }: { answer: M | undefined }) => usePacedRead(answer, MIN, same),
      { initialProps: { answer: undefined as M | undefined } },
    );
    expect(result.current).toEqual({ ask: true, value: undefined });
    rerender({ answer: { weighted: 10 } });
    expect(result.current).toEqual({ ask: true, value: { weighted: 10 } });
    // The same answer again (a resubscribe served from the cache): still asked, nothing rests.
    rerender({ answer: { weighted: 10 } });
    expect(result.current.ask).toBe(true);
    // A change: drawn at once, then the read is let go for the pace.
    rerender({ answer: { weighted: 25 } });
    expect(result.current).toEqual({ ask: false, value: { weighted: 25 } });
    rerender({ answer: undefined });
    act(() => {
      vi.advanceTimersByTime(MIN - 1);
    });
    expect(result.current).toEqual({ ask: false, value: { weighted: 25 } });
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.ask).toBe(true);
    // Asked again: the rows moved meanwhile, so this answer is drawn and the read rests again.
    rerender({ answer: { weighted: 90 } });
    expect(result.current).toEqual({ ask: false, value: { weighted: 90 } });
  });

  it('a new key (the UTC day turning) ends the rest and drops the old day’s answer', () => {
    const DAY = 86_400_000;
    const { result, rerender } = renderHook(
      ({ answer, day }: { answer: M | undefined; day: number }) =>
        usePacedRead(answer, 10 * MIN, same, day),
      { initialProps: { answer: { weighted: 10 } as M | undefined, day: 0 } },
    );
    rerender({ answer: { weighted: 25 }, day: 0 });
    expect(result.current).toEqual({ ask: false, value: { weighted: 25 } });
    // Midnight, mid-rest: asked at once, and yesterday's figure is never drawn as today's.
    rerender({ answer: undefined, day: DAY });
    expect(result.current).toEqual({ ask: true, value: undefined });
    rerender({ answer: { weighted: 3 }, day: DAY });
    expect(result.current).toEqual({ ask: true, value: { weighted: 3 } });
    // The old rest's timer never fires into the new day.
    act(() => {
      vi.advanceTimersByTime(10 * MIN);
    });
    expect(result.current.ask).toBe(true);
  });

  it('under a stream of changes, asks at most once a pace', () => {
    let weighted = 0;
    const { result, rerender } = renderHook(
      ({ answer }: { answer: M | undefined }) => usePacedRead(answer, MIN, same),
      { initialProps: { answer: { weighted } as M | undefined } },
    );
    let asks = 0;
    let wasAsking = result.current.ask;
    // An append: the row is patched twice a second for ten minutes.
    for (let s = 0; s < 1_200; s++) {
      weighted += 1;
      rerender({ answer: result.current.ask ? { weighted } : undefined });
      if (result.current.ask && !wasAsking) asks += 1;
      wasAsking = result.current.ask;
      act(() => {
        vi.advanceTimersByTime(500);
      });
    }
    expect(asks).toBeLessThanOrEqual(10);
    expect(result.current.value?.weighted).toBeGreaterThan(weighted - 2 * 60);
  });
});
