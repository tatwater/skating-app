/**
 * The cards hidden from the strip above Latest, on this phone (D503). In `prefsDb`, best-effort like
 * the rest of it: a failed read shows a card again, a failed write hides it until the app restarts.
 */

import { useSyncExternalStore } from 'react';
import { parseHidden, withHidden } from './accidentStrip';
import { readPref, writePref } from './prefsDb';

const KEY = 'accident-strip-hidden';
let hidden: string[] | null = null;
const listeners = new Set<() => void>();

function read(): string[] {
  if (hidden === null) {
    try {
      hidden = parseHidden(readPref(KEY));
    } catch {
      hidden = [];
    }
  }
  return hidden;
}

export function hideFromAccidentStrip(reportId: string): void {
  hidden = withHidden(read(), reportId);
  try {
    writePref(KEY, JSON.stringify(hidden));
  } catch {
    // Hidden for this run.
  }
  for (const l of listeners) l();
}

export function useHiddenAccidents(): readonly string[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    read,
  );
}
