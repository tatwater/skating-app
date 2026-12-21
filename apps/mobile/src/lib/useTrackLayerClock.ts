import { trackLayerClock, trackLayerClockWaitMs } from '@skating/core';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/**
 * The tracks layer's clock (`trackLayerClock`, D488), moving on by itself: on the hour while the map
 * is open, and as the app comes back to the front, so a lake left open on a still screen still
 * fades its skates and lets them go at ten days. A render alone never moves it.
 */
export function useTrackLayerClock(): number {
  const [clock, setClock] = useState(() => trackLayerClock(Date.now()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const now = Date.now();
      setClock(trackLayerClock(now));
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(tick, trackLayerClockWaitMs(now));
    };
    tick();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick();
    });
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      sub.remove();
    };
  }, []);
  return clock;
}
