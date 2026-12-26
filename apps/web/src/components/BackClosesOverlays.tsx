import { useRouterState } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { BackToCloseProvider } from '../lib/useBackToClose';
import { useCoarsePointer } from '../lib/useCoarsePointer';
import { useIsPhone } from '../lib/usePhoneLayout';
import { isConsolePath } from './admin/shell/consoleNav';

/**
 * Back puts away what's open before it leaves the page (D507), on every page but the console's:
 * on a phone, and on any touch screen, since a phone turned on its side is as wide as a laptop.
 * A laptop's Back leaves the page, as it always has.
 */
export function BackClosesOverlays({ children }: { children: ReactNode }) {
  const phone = useIsPhone();
  const touch = useCoarsePointer();
  const staff = useRouterState({ select: (s) => isConsolePath(s.location.pathname) });
  return (
    <BackToCloseProvider overlays={(phone || touch) && !staff}>{children}</BackToCloseProvider>
  );
}
