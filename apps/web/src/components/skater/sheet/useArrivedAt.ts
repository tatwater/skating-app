import { useCallback, useEffect, useState } from 'react';

/**
 * When they came to the sheet: opened it, reloaded it, or came back to it from another tab, another app
 * or a locked phone. It's what *now* means there. Between those it holds still, so nothing on offer
 * moves under a finger; `reread` is for a press that has to mean this minute.
 */
export function useArrivedAt(): [arrivedAt: number, reread: () => number] {
  const [at, setAt] = useState(() => Date.now());
  const reread = useCallback(() => {
    const now = Date.now();
    setAt(now);
    return now;
  }, []);
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === 'visible') reread();
    };
    document.addEventListener('visibilitychange', back);
    // A page the browser kept whole and showed again.
    window.addEventListener('pageshow', back);
    return () => {
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('pageshow', back);
    };
  }, [reread]);
  return [at, reread];
}
