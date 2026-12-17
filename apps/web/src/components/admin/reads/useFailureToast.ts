import { useEffect, useRef } from 'react';

import { sayRefusal } from '../said';
import type { ReadFailure } from './consoleReads';

/** The failed read's toast's one action. */
export const TRY_AGAIN = 'Try again';

/**
 * A failed read's toast, once per failure (D268: errors are toasts, never inline), with *Try again*.
 * Keyed by what failed, so a failure that stands doesn't toast again on every render. Every mode's
 * reads say their failures through it (Machinery's, through the cron drawer's re-export; Corpus's
 * hazard merges). Its toast id keeps the `cron-read:` prefix it was born with, so a toast in flight
 * across a deploy still updates in place.
 */
export function useFailureToast(failure: ReadFailure | null, title: string, key: string) {
  const failing = failure !== null && !failure.pending;
  // The latest retry, read when pressed: a failure handed back afresh is the same failure.
  const retry = useRef<() => void>(() => {});
  retry.current = failure?.retry ?? (() => {});
  useEffect(() => {
    if (!failing) return;
    sayRefusal({
      id: `cron-read:${key}`,
      title,
      action: { label: TRY_AGAIN, onAction: () => retry.current() },
    });
  }, [failing, key, title]);
}
