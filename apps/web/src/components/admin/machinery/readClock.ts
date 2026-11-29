import { MACHINERY_READ_CLOCK_MS, machineryReadClock } from '@skating/core';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * **What the Machinery pages' reads cost while a tab sits open** (B01-8c-2, the free plan: Convex
 * counts every execution of a query, and a query keyed on a changing argument re-executes each time
 * it changes).
 *
 * - **The read clock.** Every Machinery read that takes `now` is sent core's
 *   `machineryReadClock(now)` — ten minutes, not the minute — through {@link useMachineryReadClock}.
 *   The pages already re-read every verdict each second on the browser's clock from the inputs the
 *   reads carry, so the read's own clock only decides what the server must judge itself; a minute's
 *   clock re-ran each read sixty times an hour per open tab for nothing.
 * - **The UTC day** ({@link utcDayStart}): a read whose answer turns only on the day (the meter's)
 *   is sent the day's start, which holds all day.
 * - **A read paced to a cadence** ({@link usePacedRead}): a read whose rows change far faster than
 *   anyone needs to see them (today's Open-Meteo row, patched by every request during an append) is
 *   let go for a while after each change it brings, then asked again — at most one execution per
 *   pace while the rows churn, none while they rest.
 */

const DAY = 86_400_000;

/** The UTC midnight of `now`'s day: a day-keyed read's argument, the same all day. */
export const utcDayStart = (now: number): number => Math.floor(now / DAY) * DAY;

/**
 * The Machinery read clock: `Date.now()` floored to {@link MACHINERY_READ_CLOCK_MS}, moved on at each
 * boundary (one re-render, and one new subscription per read, every ten minutes).
 */
export function useMachineryReadClock(): number {
  const [clock, setClock] = useState(() => machineryReadClock(Date.now()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      const now = Date.now();
      const next = machineryReadClock(now) + MACHINERY_READ_CLOCK_MS;
      timer = setTimeout(() => {
        setClock(machineryReadClock(Date.now()));
        arm();
      }, next - now);
    };
    arm();
    return () => {
      if (timer !== undefined) clearTimeout(timer);
    };
  }, []);
  return clock;
}

/** How long a paced read rests after a change before it is asked again. */
export const METER_PACE_MS = 60_000;

/**
 * **A read paced to `paceMs`.** Give it the read's latest answer (`undefined` while it isn't asked or
 * hasn't landed) and how to compare two; it says whether to ask the read now, and the answer to draw.
 * While asked, the read is a live subscription — it costs nothing while its rows rest. When an answer
 * differs from the one drawn, it is drawn and the read is let go for `paceMs` (so the rows' churn
 * runs no execution for this tab), then asked again: one execution, whose answer is drawn at once —
 * and only if that one differs too does the read rest again. The answer drawn is never older than
 * `paceMs` plus a read's round trip.
 */
export function usePacedRead<T>(
  answer: T | undefined,
  paceMs: number,
  same: (a: T, b: T) => boolean,
  /**
   * What the answer is for (a day-keyed read's day): when it changes, the rest ends and the answer
   * held for the old key is dropped, so yesterday's figure never stands in for today's.
   */
  key?: unknown,
): {
  ask: boolean;
  value: T | undefined;
  /**
   * End the rest now, so the read is asked at once: for a change the viewer just made themselves
   * (a write that landed), which isn't background churn and must show without waiting out the pace.
   * A no-op while the read is already asked.
   */
  wake: () => void;
} {
  const [shown, setShown] = useState<T | undefined>(undefined);
  const [resting, setResting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [heldKey, setHeldKey] = useState(key);
  if (!Object.is(heldKey, key)) {
    // A new key: forget the old answer and ask at once (set during render, as React allows).
    setHeldKey(key);
    setShown(undefined);
    setResting(false);
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = undefined;
  }
  useEffect(() => {
    if (answer === undefined) return;
    if (shown !== undefined && same(shown, answer)) return;
    setShown(answer);
    // The first answer is drawn and the read kept: it rests only once its rows have moved.
    if (shown === undefined) return;
    setResting(true);
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setResting(false);
    }, paceMs);
  }, [answer, shown, same, paceMs]);
  useEffect(
    () => () => {
      if (timer.current !== undefined) clearTimeout(timer.current);
    },
    [],
  );
  const wake = useCallback(() => {
    if (timer.current !== undefined) clearTimeout(timer.current);
    timer.current = undefined;
    setResting(false);
  }, []);
  const current = Object.is(heldKey, key);
  return { ask: current ? !resting : true, value: current ? shown : undefined, wake };
}
