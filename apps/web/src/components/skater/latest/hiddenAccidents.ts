import { useCallback, useState } from 'react';

import { localStore, readJson, writeJson } from '@/stores/storage';

/** Which cards of the accident strip this reader put away, here, on this device (D501). */
const KEY = 'gli:accident-strip-hidden';
/** A card leads for days, never weeks, so a short list is every one that could still be showing. */
const KEPT = 20;

function stored(): string[] {
  const kept = readJson<unknown>(localStore(), KEY);
  return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === 'string') : [];
}

/**
 * Hiding a card takes it out of the strip and nothing else: its report goes back to its own place in
 * the list, still marked. Kept in this browser, and for the visit alone where storage is refused.
 */
export function useHiddenAccidents(): {
  hidden: ReadonlySet<string>;
  hide: (reportId: string) => void;
} {
  const [ids, setIds] = useState(stored);
  const hide = useCallback((reportId: string) => {
    // Read again: another tab may have put one away since.
    const next = [reportId, ...stored().filter((id) => id !== reportId)].slice(0, KEPT);
    writeJson(localStore(), KEY, next);
    setIds((was) => [...new Set([...next, ...was])]);
  }, []);
  return { hidden: new Set(ids), hide };
}
