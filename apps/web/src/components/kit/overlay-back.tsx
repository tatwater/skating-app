import {
  type BaseUIChangeEventDetails,
  createChangeEventDetails,
} from '@base-ui/react/internals/createBaseUIEventDetails';
import { type ReactNode, type RefObject, useRef, useState } from 'react';

import { BackLayerScope, useBackToClose, useOverlaysClose } from '@/lib/useBackToClose';

/**
 * **Back closes a kit overlay on a phone** (D507), as Esc does on a laptop. Every root that opens
 * over the page (dialog, alert dialog, sheet, drawer, popover, menu, select, info tip) goes through
 * here, so a new one gets it by using the kit. Where the app doesn't ask for it (a laptop, the
 * console, a story) this does nothing.
 *
 * - **Back asks, it doesn't take.** The overlay's own `onOpenChange` hears what Esc would tell it, so
 *   one that guards unsaved words asks about them, and one that's busy can stay.
 * - **`ownsAddress`** is for an overlay the address itself opened (`?report=`): it has a history entry
 *   already, and Back from it is the page before. Without this, closing it would take two.
 */
export interface OverlayBackProps {
  /** The address opened this, so Back already leaves it. */
  ownsAddress?: boolean;
}

interface RootActions {
  close: () => void;
}

interface RootProps {
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  // biome-ignore lint/suspicious/noExplicitAny: each root's details carry its own reasons, and only `isCanceled` is read here
  onOpenChange?: ((open: boolean, details: any) => void) | undefined;
  // biome-ignore lint/suspicious/noExplicitAny: each root's actions are its own; `close` is all of theirs
  actionsRef?: RefObject<any> | undefined;
}

/** What a root passes on (`root`), and what goes around it (`scope`). */
export function useOverlayBack<Props extends RootProps>({
  ownsAddress = false,
  ...props
}: Props & OverlayBackProps): {
  root: Omit<Props, keyof OverlayBackProps>;
  scope: (children: ReactNode) => ReactNode;
} {
  const { open, defaultOpen = false, onOpenChange, actionsRef } = props as RootProps;
  // One nobody holds open from outside keeps its own state, and is closed from inside.
  const [own, setOwn] = useState(defaultOpen);
  const ownActions = useRef<RootActions | null>(null);
  const actions = (actionsRef as RefObject<RootActions | null> | undefined) ?? ownActions;
  const enabled = useOverlaysClose() && !ownsAddress;
  const layer = useBackToClose({
    open: open ?? own,
    onClose: () => {
      if (open === undefined) actions.current?.close();
      else onOpenChange?.(false, createChangeEventDetails('escape-key'));
    },
    enabled,
  });
  const root = {
    ...props,
    ...(open === undefined
      ? {
          actionsRef: actions,
          onOpenChange: (next: boolean, details: BaseUIChangeEventDetails<string>) => {
            onOpenChange?.(next, details);
            if (!details.isCanceled) setOwn(next);
          },
        }
      : {}),
  } as unknown as Omit<Props, keyof OverlayBackProps>;
  return { root, scope: (children) => <BackLayerScope layer={layer}>{children}</BackLayerScope> };
}
