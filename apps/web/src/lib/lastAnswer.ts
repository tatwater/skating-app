import { useState } from 'react';

/**
 * A Convex read's answer, or the last one it gave while it has none. A connection that drops (or a
 * sign-in token being renewed) leaves a skipped read `undefined` again, and a screen that already
 * knew the answer shouldn't change its mind over that. `undefined` only until the first answer.
 */
export function useLastAnswer<T>(answer: T | undefined): T | undefined {
  const [last, setLast] = useState<T | undefined>(answer);
  // Storing the answer as it renders is React's own pattern for state that follows a value.
  if (answer !== undefined && answer !== last) setLast(() => answer);
  return answer !== undefined ? answer : last;
}
