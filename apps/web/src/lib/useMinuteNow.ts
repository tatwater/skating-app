import { useEffect, useState } from 'react';

const MINUTE_MS = 60_000;

/** The instant a screen reads its ages and limits against, moved on once a minute. */
export function useMinuteNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => clearInterval(id);
  }, []);
  return now;
}
