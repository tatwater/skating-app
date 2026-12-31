import { useEffect, useState } from 'react';

const MINUTE_MS = 60_000;

/**
 * The instant a screen reads its ages and limits against, moved on as each minute turns, so two of them
 * on one screen never say different times. Nobody reads a hidden page: it stops there, and is right
 * again the moment they're back.
 */
export function useMinuteNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    // Timed again at every turn, so a late one doesn't make the rest late.
    const wait = () => {
      clearInterval(timer);
      timer = setInterval(read, MINUTE_MS - (Date.now() % MINUTE_MS));
    };
    const read = () => {
      setNow(Date.now());
      wait();
    };
    const look = () => (document.visibilityState === 'visible' ? read() : clearInterval(timer));
    if (document.visibilityState === 'visible') wait();
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, []);
  return now;
}
