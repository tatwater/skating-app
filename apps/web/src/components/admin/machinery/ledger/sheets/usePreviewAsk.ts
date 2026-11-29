import { useEffect, useState } from 'react';

import type { LedgerRepricePreviewArgs } from '../ledgerTypes';

/** How long a draft price rests before its reprice is asked: a pause in typing, not every key. */
export const PREVIEW_DEBOUNCE_MS = 400;

/**
 * **What the reprice preview is asked, and when** (Change rate's box): the draft's preview args
 * once they have stood still for {@link PREVIEW_DEBOUNCE_MS}, so typing "0.0035" asks once, not six
 * times. A draft the form would refuse has no args (`previewArgsOf` answers `null`) and is never
 * sent; it lets go of the last ask at once, so no box speaks for a draft that's gone.
 */
export function usePreviewAsk(
  args: LedgerRepricePreviewArgs | null,
  delayMs: number = PREVIEW_DEBOUNCE_MS,
): LedgerRepricePreviewArgs | null {
  const key = args === null ? null : JSON.stringify(args);
  const [asked, setAsked] = useState<{ key: string; args: LedgerRepricePreviewArgs } | null>(null);
  useEffect(() => {
    if (key === null) return;
    const timer = setTimeout(
      () => setAsked({ key, args: JSON.parse(key) as LedgerRepricePreviewArgs }),
      delayMs,
    );
    return () => clearTimeout(timer);
  }, [key, delayMs]);
  // Only the ask that matches today's draft: a stale one (or one for a draft now refused) is none.
  return asked !== null && asked.key === key ? asked.args : null;
}
