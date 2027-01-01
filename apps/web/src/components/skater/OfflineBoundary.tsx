import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';

import { retryConnection, useBrowserOnline, useConnection } from '@/lib/useConnection';

import { Splash } from '../Splash';
import { OfflinePlate, OfflineScreen, StillOpeningScreen } from './OfflineScreen';

/**
 * Where the offline states mount. Both read the connection only once mounted on the client: the
 * server has no socket to ask, and the first client render must match the server's.
 */

const noop = () => () => {};
function useMounted(): boolean {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
}

/**
 * The escalation every gate hold needs: `children` while the app starts, and the first-load offline
 * screen (8.12) once the socket has never opened and the grace has run out — without it, a first
 * load with no network sits on the hold forever, whatever that hold looks like.
 *
 * Shared rather than baked into the splash, because the hold is a splash only on a cold start: from
 * the second load of a browser session it is `BootScreen` (`lib/boot.ts`), and a skeleton that never
 * becomes the offline screen is a page that silently never loads.
 *
 * The socket can open and the page still not: Clerk out of reach, or its script never loaded. So past
 * `OPENED_BY_MS` any hold says that it's taking long, or `late`, where there's something truer to say.
 */
export function FirstLoadHold({ children, late }: { children: ReactNode; late?: ReactNode }) {
  if (!useMounted()) return children;
  return <ConnectedFirstLoad late={late}>{children}</ConnectedFirstLoad>;
}

/** How long the page has to open before a word. */
export const OPENED_BY_MS = 10_000;

/** The auth gate's cold-start hold: the splash, and the offline screen if the socket never opens. */
export function FirstLoadSplash() {
  return (
    <FirstLoadHold>
      <Splash />
    </FirstLoadHold>
  );
}

function ConnectedFirstLoad({ children, late }: { children: ReactNode; late: ReactNode }) {
  const connection = useConnection();
  const browserOnline = useBrowserOnline();
  const [isLate, setIsLate] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setIsLate(true), OPENED_BY_MS);
    return () => window.clearTimeout(timer);
  }, []);
  if (connection.status === 'offline' && connection.firstLoad) {
    return (
      <OfflineScreen
        lastTriedAt={connection.lastTriedAt}
        onRetry={() => retryConnection(browserOnline)}
      />
    );
  }
  if (isLate) return late ?? <StillOpeningScreen onRetry={() => retryConnection(browserOnline)} />;
  return children;
}

/**
 * The plate at the page's head when the connection drops mid-session (8.13/8.17), under the top bar.
 */
export function OfflineOverPage() {
  return useMounted() ? <ConnectedOverPage /> : null;
}

function ConnectedOverPage() {
  const connection = useConnection();
  const browserOnline = useBrowserOnline();
  if (connection.status !== 'offline' || connection.firstLoad) return null;
  return (
    <OfflinePlate
      since={connection.lastConnectedAt}
      onRetry={() => retryConnection(browserOnline)}
    />
  );
}
