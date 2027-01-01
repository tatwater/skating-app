import { createContext, type ReactNode, useContext } from 'react';

/**
 * Which kit overlay an overlay was opened from. Base UI draws no backdrop for a dialog nested in
 * another, whatever that other is: over a phone's lake drawer, which has no scrim of its own, a
 * question sat on an undimmed page whose tab bar still took presses. So a dialog knows what is under
 * it, and asks for its backdrop where nothing else covers the page.
 *
 * Each root provides itself, so this follows the same nesting Base UI's own context does, portals
 * included.
 */
type OverlayKind = 'dialog' | 'sheet' | 'drawer' | 'viewer';

const OverlayContext = createContext<{ self: OverlayKind | null; under: OverlayKind | null }>({
  self: null,
  under: null,
});

/** Around an overlay's root: what opens inside it is nested in a `kind`. */
export function OverlayRoot({ kind, children }: { kind: OverlayKind; children: ReactNode }) {
  const { self } = useContext(OverlayContext);
  return (
    <OverlayContext.Provider value={{ self: kind, under: self }}>
      {children}
    </OverlayContext.Provider>
  );
}

/**
 * How a dialog's scrim behaves over what it was opened from (called inside the dialog's own root).
 *
 * - **A drawer** neither dims nor covers itself: the scrim is drawn on the sheets' layer, over it.
 * - **A sheet** dims and covers itself (`SheetContent`), so the scrim stays under it and covers the
 *   rest: a phone's tab bar, a top bar outside the sheet's container. At a laptop's width it's
 *   clear, since the page there is already under the sheet's own scrim, but it still takes the press.
 * - **A viewer** (a photo over the whole page) is above every dialog's layer, so a question raised from
 *   it takes the ones over it, scrim and popup both (`popup`).
 * - **A dialog** keeps Base UI's rule: no second scrim, so nothing is dimmed twice.
 *
 * `drawn`: the dialog draws its scrim wherever it opens, so over a sheet it keeps its color.
 */
export function useNestedScrim(drawn = false): {
  forced: boolean;
  className?: string;
  /** The popup's own layer, where it isn't the usual one. */
  popup?: string;
} {
  const { under } = useContext(OverlayContext);
  if (under === 'viewer') {
    return {
      forced: true,
      className: 'z-[calc(var(--z-viewer)+1)]',
      popup: 'z-[calc(var(--z-viewer)+2)]',
    };
  }
  if (under === 'drawer') return { forced: true, className: 'z-(--z-sheet)' };
  if (under === 'sheet') {
    return drawn ? { forced: true } : { forced: true, className: 'md:bg-transparent' };
  }
  return { forced: false };
}
