import type { MouseEvent as ReactMouseEvent } from 'react';
import { createContext, useCallback, useContext, useEffect } from 'react';

import { focusOwnsPrintableKeys } from '@/lib/keys';
import { type ChromeOverlay, useChromeStore } from '@/stores/chromeStore';

/**
 * The top bar's shared mechanics: one overlay at a time, one Esc per screen, `/` for search, and
 * links that route in-app on a plain click but still open in a new tab on a modified one.
 *
 * `useChromeStore` is the single source for which overlay is open (search, notifications, the
 * avatar menu). Each overlay's Base UI root is controlled from it, so opening one closes the other
 * and "the outermost open thing" is always well-defined.
 */

/** An overlay's controlled `open` and the `onOpenChange` its Base UI root calls. */
export function useChromeOverlay(kind: ChromeOverlay): {
  open: boolean;
  onOpenChange: (next: boolean) => void;
} {
  const open = useChromeStore((s) => s.overlay === kind);
  const onOpenChange = useCallback(
    (next: boolean) => {
      const { overlay, setOverlay } = useChromeStore.getState();
      if (next) setOverlay(kind);
      // A close only closes *this* overlay: pressing the avatar while the bell's plate is open
      // reports the plate's outside-press after the menu has already claimed the store.
      else if (overlay === kind) setOverlay(null);
    },
    [kind],
  );
  return { open, onOpenChange };
}

/** Dialogs by their role, over a page that stays live. */
const LIVE_PAGE =
  ':not([inert]):not([data-slot="popover-content"]):not([data-slot="inset-card"]):not([data-slot="phone-lake-drawer"]):not([data-slot="toast"])';
const BLOCKS = `[role="dialog"]${LIVE_PAGE},[role="alertdialog"]:not([data-slot="toast"]),[data-slot="sheet-content"]`;

/**
 * A modal surface the top bar must not open search over: a dialog, an alert dialog, or a sheet
 * (the New report sheet is a dialog). The bell's own plate is a dialog too, but it's chrome — `/`
 * from inside it moves to search, as the one-overlay rule says. An inset card (a report, hazard or
 * bounty) is a non-modal dialog that *is* the page's column, so it doesn't block either — nor does
 * the phone's lake drawer (row 9), the same column in a sheet over the map. Nor does a report that's
 * been closed and is still sliding out (`PanelDrawer`), nor a toast, which Base UI calls a dialog too.
 */
export function blockingModalOpen(root: ParentNode = document): boolean {
  return root.querySelector(BLOCKS) !== null;
}

/**
 * Whether something modal covers the page now: what stops a wheel or `/` from reaching it. One that's been
 * closed and is still on its way out doesn't. `blockingModalOpen` counts that one too, for the Esc that
 * closed it: nothing else may hear the same press and close as well.
 */
export function pageCovered(root: ParentNode = document): boolean {
  return [...root.querySelectorAll(BLOCKS)].some((el) => !el.hasAttribute('data-closed'));
}

/**
 * The shell's two keys, on `window` in the capture phase so they run before anything on the page:
 *
 * - **Esc** closes the open overlay and stops there — an inset card or sheet under the overlay
 *   never sees that Esc, which is what "one Esc per screen" means. With no overlay open, Esc
 *   passes through untouched to whatever owns it.
 * - **`/`** opens search from any page, unless focus is typing (a field, or a composite with its own
 *   type-ahead), a modifier is held, or a modal is open over the page.
 */
export function useChromeKeys(onOpenSearch: () => void): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const { overlay, setOverlay } = useChromeStore.getState();
        if (overlay === null) return;
        event.preventDefault();
        event.stopPropagation();
        setOverlay(null);
        return;
      }
      if (event.key !== '/' || event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (focusOwnsPrintableKeys() || pageCovered()) return;
      event.preventDefault();
      onOpenSearch();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onOpenSearch]);
}

/** A press the browser should handle itself: a modifier, a middle click, or a `target` link. */
export function isPlainLeftClick(event: ReactMouseEvent<HTMLElement>): boolean {
  if (event.defaultPrevented || event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  const target = event.currentTarget.getAttribute('target');
  return target === null || target === '_self';
}

/**
 * The props for an in-app link: a real `href` (so open-in-new-tab and copy-link work) and a click
 * that hands a plain press to the router instead of reloading the document.
 */
export function navLinkProps(
  href: string,
  onNavigate: (href: string) => void,
): { href: string; onClick: (event: ReactMouseEvent<HTMLElement>) => void } {
  return {
    href,
    onClick: (event) => {
      if (!isPlainLeftClick(event)) return;
      event.preventDefault();
      onNavigate(href);
    },
  };
}

/** Which top-level page a path belongs to, for the top bar's lit link. */
export function activeTopLevel(pathname: string): 'explore' | 'latest' | null {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname;
  if (path === '/' || /^\/(water|report|hazard|bounty)\/[^/]+$/.test(path)) return 'explore';
  if (path === '/latest' || path === '/feed') return 'latest';
  return null;
}

/**
 * Does the page under the shell mount the report sheet's host? The skater layout does; `/about` and
 * the signed-in 404 wear the shell outside it, where a `?post=` would be read by nothing.
 */
export const SheetHostContext = createContext(true);

/**
 * Where New report goes: over this page when the sheet's host is under it (`withNewReport`), else
 * over Explore — never a `?post=new` on a page that can't open it.
 */
export function useNewReportHref(): (pathname: string, search: string) => string {
  const hosted = useContext(SheetHostContext);
  return useCallback(
    (pathname: string, search: string) =>
      hosted ? withNewReport(pathname, search) : withNewReport('/', ''),
    [hosted],
  );
}

/**
 * Where a draft already begun is opened again, by what `?post=` calls it (`new`, or the report it edits):
 * over this page, or over Explore from one with no sheet host, as New report is.
 */
export function useDraftHref(): (pathname: string, search: string, post: string) => string {
  const hosted = useContext(SheetHostContext);
  return useCallback(
    (pathname: string, search: string, post: string) => {
      const params = new URLSearchParams(hosted ? search : '');
      params.set('post', post);
      return `${hosted ? pathname : '/'}?${params.toString()}`;
    },
    [hosted],
  );
}

/**
 * The current URL with `?post=new` added, keeping every other param: the New report sheet opens
 * over whatever page it was asked from (D242), so the page underneath stays where it was.
 */
export function withNewReport(pathname: string, search: string, postBody?: string): string {
  const params = new URLSearchParams(search);
  params.set('post', 'new');
  if (postBody !== undefined) params.set('postBody', postBody);
  else params.delete('postBody');
  return `${pathname}?${params.toString()}`;
}
