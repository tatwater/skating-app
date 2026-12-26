import { useBlocker } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';

import { HazardSheetFrame } from '../sheet/HazardSheetFrame';

/**
 * The lake's *Report a hazard* (`?act=hazard`, boards 3.1–3.8) in **the New report sheet's frame**
 * (Review 2: the map on the left, only the hazard's questions on the right) — a sheet over the lake
 * page, as the report sheet sits, with its own short-lived instrument map beside J's flow. The
 * region map stays behind the scrim exactly as the lake's view declared it.
 *
 * While a report sheet is open over the same page (`?post=`), this one steps aside: the report's
 * instrument and this one's would be two maps over the region's, and the GL budget is two. The
 * draft is the store's, so it is all still there when the report closes.
 *
 * **Back closes the sheet, never the page under it.** Opened from the lake it already does — the lake
 * is the entry before. Come to straight from another page (a link carrying `?act=hazard`), Back would
 * take both: there it's held, and the sheet closes over the lake it was for.
 *
 * **It closes once the browser is back on this page's entry.** By the time a Back can be held the
 * browser has already stepped off the entry, and the router steps it back on a moment later. Closing
 * writes the lake's address over the entry that's current, so closing in between wrote it over the page
 * before: that page was lost, and this one's `?act=hazard` was left to open the sheet again.
 */
export function HazardSheetHost({
  waterBodyId,
  subAreaId,
  reportOpen,
  onClose,
}: {
  waterBodyId: string;
  subAreaId?: string;
  /** `?post=` is on the URL: the report sheet has the screen. */
  reportOpen: boolean;
  onClose: () => void;
}) {
  const latest = useRef(onClose);
  latest.current = onClose;
  const closing = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      if (closing.current) window.removeEventListener('popstate', closing.current);
    },
    [],
  );
  useBlocker({
    shouldBlockFn: ({ current, next, action }) => {
      if (action === 'PUSH' || action === 'REPLACE' || next.pathname === current.pathname) {
        return false;
      }
      if (closing.current === null) {
        const close = () => {
          closing.current = null;
          latest.current();
        };
        closing.current = close;
        // The step that brings the browser back. It isn't the one being held: that event is already
        // being told, so a listener added now doesn't hear it.
        window.addEventListener('popstate', close, { once: true });
      }
      return true;
    },
    enableBeforeUnload: false,
    disabled: reportOpen,
  });
  if (reportOpen) return null;
  return (
    <HazardSheetFrame
      waterBodyId={waterBodyId}
      {...(subAreaId !== undefined ? { subAreaId } : {})}
      onClose={onClose}
    />
  );
}
