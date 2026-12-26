import { useRouter } from '@tanstack/react-router';
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { type BackLayer, type BackStack, createBackStack } from './backStack';

/**
 * **Back closes what's open over the page** (`backStack`, which says how). Under `BackToCloseProvider`
 * every kit dialog, sheet, menu, popover and select does this by itself (`kit/overlay-back`), so a
 * new one has nothing to do. `useBackToClose` is for what isn't one of those: a pane that takes the
 * page over, a viewer that closes on Back on a laptop too.
 */

const StackContext = createContext<{ stack: BackStack; overlays: boolean } | null>(null);
/** The overlay this is drawn in, so what opens from it is known to be over it. */
const LayerContext = createContext<BackLayer | null>(null);

/**
 * One per history, and kept: what it listens for goes on whatever is on the page, and React's
 * development double-run must not step off a left-behind entry twice.
 */
const stacks = new WeakMap<object, ReturnType<typeof createBackStack>>();

export function backStackOf(router: Parameters<typeof createBackStack>[0]) {
  let stack = stacks.get(router.history);
  if (stack === undefined) {
    stack = createBackStack(router);
    stacks.set(router.history, stack);
  }
  return stack;
}

export function BackToCloseProvider({
  overlays,
  children,
}: {
  /** Back closes the kit's overlays here: a phone, or anything worked by touch, off the console. */
  overlays: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const [stack, setStack] = useState<BackStack | null>(null);
  useEffect(() => setStack(backStackOf(router)), [router]);
  const value = useMemo(() => (stack === null ? null : { stack, overlays }), [stack, overlays]);
  return <StackContext.Provider value={value}>{children}</StackContext.Provider>;
}

/** Whether Back closes the kit's own overlays here. */
export function useOverlaysClose(): boolean {
  return useContext(StackContext)?.overlays === true;
}

/** Holds a place in what Back closes while `open`. Returns the layer, for `BackLayerScope`. */
export function useBackToClose({
  open,
  onClose,
  enabled,
}: {
  open: boolean;
  /** Puts it away as Esc would. It may ask first, or refuse: Back leaves it there if so. */
  onClose: () => void;
  /** Where Back is the way this closes. */
  enabled: boolean;
}): BackLayer {
  const stack = useContext(StackContext)?.stack;
  const within = useContext(LayerContext);
  const latest = useRef(onClose);
  latest.current = onClose;
  const layer = useMemo<BackLayer>(() => ({ close: () => latest.current(), within }), [within]);
  // Before paint: Back asks what's still open as soon as it has closed something.
  useLayoutEffect(
    () => (open && enabled ? stack?.add(layer) : undefined),
    [open, enabled, stack, layer],
  );
  return layer;
}

/** Around what an overlay draws: anything opened in there is over it. */
export function BackLayerScope({ layer, children }: { layer: BackLayer; children: ReactNode }) {
  return <LayerContext.Provider value={layer}>{children}</LayerContext.Provider>;
}
