import { groupShareDayOf } from '@skating/core';
import { useEffect, useState } from 'react';

/** How often an open page looks whether the US Eastern day has turned. */
export const SHARE_DAY_CHECK_MS = 60_000;

/**
 * **The share day an open page reads against** (B08-3b): the US Eastern day the day's three are
 * counted in, looked at once a minute. It goes to the share reads as an argument so a new day asks
 * them again — a Convex read never re-runs on the clock alone, so without it a page left open past
 * midnight would keep "0 left today" until something else changed. The server counts by its own
 * clock either way; this only says when to ask.
 */
export function useShareDay(): number {
  const [day, setDay] = useState(() => groupShareDayOf(Date.now()));
  useEffect(() => {
    const id = window.setInterval(() => setDay(groupShareDayOf(Date.now())), SHARE_DAY_CHECK_MS);
    return () => window.clearInterval(id);
  }, []);
  return day;
}
