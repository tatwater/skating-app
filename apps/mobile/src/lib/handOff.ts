import { useSyncExternalStore } from 'react';

/**
 * **Something the report sheet asks of the map.** The sheet is on its own tab, off the map's provider, so the
 * ask is a module note the map listens for: left once, taken once.
 */
export function handOff<T>() {
  let pending: T | null = null;
  const listeners = new Set<() => void>();
  const set = (next: T | null) => {
    pending = next;
    for (const l of listeners) l();
  };
  const read = () => pending;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  return {
    leave: (ask: T): void => set(ask),
    /** Take the pending ask, leaving none: one ask, one draw. */
    take: (): T | null => {
      const taken = pending;
      if (taken !== null) set(null);
      return taken;
    },
    usePending: (): T | null => useSyncExternalStore(subscribe, read, read),
  };
}
