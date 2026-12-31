import { useRef } from 'react';

/**
 * A read whose question changes under it — the clock (`{ now: minute }`, or the day), or what someone
 * is typing. Each new question is a new subscription, which `useQuery` answers `undefined` until it
 * lands, so without this what it draws would blink out each time. `value` while it has one, else the
 * last it had; `undefined` while `skip` (the read isn't asked for), which also forgets what was held.
 */
export function useHeldRead<T>(value: T | undefined, skip: boolean): T | undefined {
  const held = useRef<T | undefined>(undefined);
  if (skip) held.current = undefined;
  else if (value !== undefined) held.current = value;
  return held.current;
}
