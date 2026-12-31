import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/**
 * The time, read again each minute and when the app is come back to, for words that go stale in an open
 * sheet: "Closed now · opens 6:42 AM", "yesterday evening". Everything read against it is to the minute.
 * Stopped where `active` is false.
 */
export function useMinuteTick(active = true): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const read = () => setNowMs(Date.now());
    const id = setInterval(read, 60_000);
    const back = AppState.addEventListener('change', (state) => {
      if (state === 'active') read();
    });
    return () => {
      clearInterval(id);
      back.remove();
    };
  }, [active]);
  return nowMs;
}
