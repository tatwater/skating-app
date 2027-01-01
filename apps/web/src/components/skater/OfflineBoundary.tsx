import { type ReactNode, useEffect, useSyncExternalStore } from 'react';

import { anythingSending } from '@/lib/sends';
import { retryConnection, useBrowserOnline, useConnection } from '@/lib/useConnection';

import { Splash } from '../Splash';
import { OfflinePlate, OfflineScreen } from './OfflineScreen';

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
 */
export function FirstLoadHold({ children }: { children: ReactNode }) {
  if (!useMounted()) return children;
  return <ConnectedFirstLoad>{children}</ConnectedFirstLoad>;
}

/** The auth gate's cold-start hold: the splash, and the offline screen if the socket never opens. */
export function FirstLoadSplash() {
  return (
    <FirstLoadHold>
      <Splash />
    </FirstLoadHold>
  );
}

function ConnectedFirstLoad({ children }: { children: ReactNode }) {
  const connection = useConnection();
  const browserOnline = useBrowserOnline();
  if (connection.status === 'offline' && connection.firstLoad) {
    return (
      <OfflineScreen
        lastTriedAt={connection.lastTriedAt}
        onRetry={() => retryConnection(browserOnline)}
      />
    );
  }
  return children;
}

/**
 * The plate at the page's head when the connection drops mid-session (8.13/8.17), under the top bar.
 *
 * And the browser's own question before the page goes while something sent is still waiting: it's held
 * in memory (`lib/sends`), and *Try again* reloads. Convex asks it only of what had already left. Read as
 * the page goes, not as this last drew: a page that leaves the moment its own write lands isn't asked.
 */
export function OfflineOverPage() {
  return useMounted() ? <ConnectedOverPage /> : null;
}

function ConnectedOverPage() {
  const connection = useConnection();
  const browserOnline = useBrowserOnline();
  useEffect(() => {
    const ask = (event: BeforeUnloadEvent) => {
      if (anythingSending()) event.preventDefault();
    };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, []);
  if (connection.status !== 'offline' || connection.firstLoad) return null;
  return (
    <OfflinePlate
      since={connection.lastConnectedAt}
      onRetry={() => retryConnection(browserOnline)}
    />
  );
}
