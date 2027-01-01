import type { Dialog as DialogPrimitive } from '@base-ui/react/dialog';
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';

/**
 * What a kit overlay knows of the ones it was opened from, and the one rule they share: **one scrim,
 * under whatever is on top** (D642). A question asked from a sheet, a drawer or a card draws its own scrim
 * over the whole window, what asked it included, and the scrims beneath step out while it's up. So
 * everything behind is dimmed once and evenly, and a press anywhere outside the question lands on
 * its scrim, which is the only thing Base UI closes on.
 *
 * Left to itself Base UI draws no backdrop for a dialog nested in another, and each overlay that made
 * up for it did so its own way: a top bar stayed lit, and a press on the sheet reached nothing.
 *
 * Each root provides itself, so this follows the same nesting Base UI's own context does, portals
 * included. A `card` is a dialog as wide as a column of the page (the lake's `InsetCard`), and a `viewer` a
 * photo over the whole of it.
 */
type OverlayKind = 'dialog' | 'sheet' | 'drawer' | 'card' | 'viewer';

interface Layer {
  self: OverlayKind | null;
  under: OverlayKind | null;
  /** Something opened from this one has a scrim of its own over the whole window. */
  covered: boolean;
  /** Covers this one and all it was opened from, until the function it hands back is called. */
  cover: () => () => void;
  /** The same, for what this one was opened from. */
  coverBelow: () => () => void;
}

const nothingToCover = () => () => {};

const OverlayContext = createContext<Layer>({
  self: null,
  under: null,
  covered: false,
  cover: nothingToCover,
  coverBelow: nothingToCover,
});

/** Around an overlay's root: what opens inside it is nested in a `kind`. */
export function OverlayRoot({ kind, children }: { kind: OverlayKind; children: ReactNode }) {
  const { self: under, cover: coverBelow } = useContext(OverlayContext);
  const [covers, setCovers] = useState(0);
  const cover = useCallback(() => {
    setCovers((n) => n + 1);
    const uncoverBelow = coverBelow();
    return () => {
      setCovers((n) => n - 1);
      uncoverBelow();
    };
  }, [coverBelow]);
  const covered = covers > 0;
  const layer = useMemo(
    () => ({ self: kind, under, covered, cover, coverBelow }),
    [kind, under, covered, cover, coverBelow],
  );
  return <OverlayContext.Provider value={layer}>{children}</OverlayContext.Provider>;
}

/** Whether a question over this overlay is dimming it, and the page with it (called in its root). */
export function useCovered(): boolean {
  return useContext(OverlayContext).covered;
}

/** On an overlay's scrim, with `data-covered`: it fades out as the one over it fades in. */
export const COVERED =
  'data-covered:opacity-0 data-covered:duration-(--duration-base) data-covered:ease-standard';

/** A scrim over the whole window: while it's open, no scrim under it is drawn. */
function CoveringScrim({ open, ...props }: ComponentProps<'div'> & { open: boolean }) {
  const { coverBelow } = useContext(OverlayContext);
  useLayoutEffect(() => (open ? coverBelow() : undefined), [open, coverBelow]);
  return <div {...props} />;
}

const renderCovering = (props: ComponentProps<'div'>, { open }: { open: boolean }) => (
  <CoveringScrim {...props} open={open} />
);

/**
 * What a dialog's backdrop needs when it was opened from another overlay (called inside the dialog's
 * own root): to be drawn at all, a place over what asked (the sheets' layer, which it comes later on),
 * and to step the scrims beneath out.
 *
 * - **`scoped`**: it covers its container and no more, so what's beneath keeps its own scrim.
 * - **`viewer`**: on its own layer, over every sheet. From another dialog it draws none, as a viewer
 *   stacked on one (a hazard over the report) is as large as what it covers.
 *
 * A photo over the whole page is above every sheet's layer, so a question asked from one takes the two
 * over it: the scrim's, and the popup's own (`popup`).
 */
export function useNestedScrim({
  scoped = false,
  viewer = false,
}: {
  scoped?: boolean;
  viewer?: boolean;
}): {
  forced: boolean;
  className?: string;
  render?: DialogPrimitive.Backdrop.Props['render'];
  /** The popup's own layer, where it isn't the usual one. */
  popup?: string;
} {
  const { under } = useContext(OverlayContext);
  if (under === null || (viewer && (under === 'dialog' || under === 'viewer'))) {
    return { forced: false };
  }
  const layers =
    under === 'viewer'
      ? { className: 'z-[calc(var(--z-viewer)+1)]', popup: 'z-[calc(var(--z-viewer)+2)]' }
      : { className: 'z-(--z-sheet)' };
  return {
    forced: true,
    ...(viewer ? {} : layers),
    ...(scoped ? {} : { render: renderCovering }),
  };
}
