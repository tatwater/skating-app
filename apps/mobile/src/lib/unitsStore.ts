/**
 * The units this phone reads and types in (D558). The profile's choice is the truth; this is the copy
 * kept on the phone, so a lake opened with no signal is still in centimeters. Another tenant of
 * `prefsDb`, read synchronously for the reason `themePreferenceStore` is.
 */

import { isUnits, type Units } from '@skating/core';
import { useSyncExternalStore } from 'react';
import { readPref, writePref } from './prefsDb';

export const UNITS_KEY = 'units';

let current: Units | null = null;
const listeners = new Set<() => void>();

/** For whoever isn't drawing: a hook's {@link useUnits} otherwise. */
export function currentUnits(): Units {
  if (current === null) {
    current = 'us';
    try {
      const kept = readPref(UNITS_KEY);
      if (isUnits(kept)) current = kept;
    } catch {
      // Best-effort: US until the profile arrives.
    }
  }
  return current;
}

export function keepUnits(units: Units): void {
  if (units === currentUnits()) return;
  current = units;
  try {
    writePref(UNITS_KEY, units);
  } catch {
    // Best-effort: this session still has it.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useUnits = (): Units => useSyncExternalStore(subscribe, currentUnits, currentUnits);
