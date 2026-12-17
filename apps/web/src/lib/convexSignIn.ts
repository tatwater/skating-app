import { useAuth } from '@clerk/tanstack-react-start';
import * as Sentry from '@sentry/tanstackstart-react';
import {
  type ConvexSignIn,
  readConvexSignIn,
  type SocketSnapshot,
  socketDropsSince,
} from '@skating/core';
import { useConvex, useConvexAuth } from 'convex/react';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { isConfigured } from './env';

/**
 * Whether Convex accepted the Clerk sign-in, for the gate (core's `readConvexSignIn`, which says why
 * Convex's own state can't be read raw). Three pieces, one per place they have to live:
 *
 * - **`useAuthForConvex`** is the `useAuth` handed to `ConvexProviderWithClerk`. It is Clerk's, except
 *   that for one render at the start of each Clerk session — and of each retry — it reports Clerk as
 *   still loading. That is the one input that makes Convex's provider drop what it last knew and start
 *   again from "loading", so a fresh sign-in or sign-up never reads, for a moment, as the previous
 *   sign-out's `false` (which is exactly what a refusal looks like), and a retry asks for a new token.
 * - **`retryConvexSignIn`** starts such a render: the failure screen's *Try again*, and the gate's one
 *   quiet retry. No reload, so the page and the URL stay.
 * - **`useConvexSignIn`** is the gate's read: Convex's answer, the socket (up or down, and how often
 *   it has dropped since this attempt began), and the quiet retry.
 *
 * The phone has the same three (`apps/mobile/src/lib/convexSignIn.ts`); only the Clerk and Sentry
 * packages differ.
 */

let attempt = 0;
const listeners = new Set<() => void>();
const subscribeAttempt = (onChange: () => void) => {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
};
const readAttempt = () => attempt;

/** Asks Convex for the sign-in again, with a fresh token from Clerk. */
export function retryConvexSignIn(): void {
  attempt += 1;
  for (const onChange of listeners) onChange();
}

type ClerkAuth = ReturnType<typeof useAuth>;

/** Names the current sign-in attempt: this Clerk session, this retry. `null` while signed out. */
function useAttemptKey(auth: ClerkAuth): string | null {
  const tries = useSyncExternalStore(subscribeAttempt, readAttempt, readAttempt);
  return auth.isLoaded && auth.isSignedIn ? `${auth.sessionId}#${tries}` : null;
}

/** Clerk's `useAuth`, made to start Convex afresh for every session and every retry. */
export function useAuthForConvex(): ClerkAuth {
  const auth = useAuth();
  const key = useAttemptKey(auth);
  const [started, setStarted] = useState<string | null>(null);
  const fresh = key !== null && key !== started;
  useEffect(() => {
    if (fresh) setStarted(key);
  }, [fresh, key]);
  // Loading and signed out together: the provider resets to "loading" and asks for no token yet,
  // so the next render — Clerk's real answer — asks for exactly one.
  return fresh ? ({ ...auth, isLoaded: false, isSignedIn: undefined } as ClerkAuth) : auth;
}

/**
 * The socket: whether it is up, and how many times it has ever opened. Read off the client directly
 * rather than through `useConvexConnectionState`, so the server render — which has no socket, and
 * must not open one — and hydration read "down, never opened", and the client reads the truth once
 * mounted. Two reads, not one object, so each snapshot is a value React can compare.
 */
function useSocket(): SocketSnapshot {
  const convex = useConvex();
  const subscribe = useCallback(
    (onChange: () => void) => convex.subscribeToConnectionState(() => onChange()),
    [convex],
  );
  const connected = useSyncExternalStore(
    subscribe,
    () => convex.connectionState().isWebSocketConnected,
    () => false,
  );
  const opens = useSyncExternalStore(
    subscribe,
    () => convex.connectionState().connectionCount,
    () => 0,
  );
  return { connected, opens };
}

/**
 * The socket's drops since the attempt named `key` began: counted from where the socket stood when
 * the attempt started, so *Try again* (a new key) starts the count over. 0 while signed out, and on
 * the attempt's first render, before its starting point is set.
 */
function useDropsSince(key: string | null, socket: SocketSnapshot): number {
  const [start, setStart] = useState<(SocketSnapshot & { key: string }) | null>(null);
  const started = start !== null && start.key === key;
  useEffect(() => {
    if (key !== null && !started) setStart({ key, ...socket });
  }, [key, started, socket]);
  return started ? socketDropsSince(start, socket) : 0;
}

/** What Convex says about the current sign-in, for `resolveEntryRoute`. Mounted once, in `AuthGate`. */
export function useConvexSignIn(): ConvexSignIn {
  const auth = useAuth();
  const { isSignedIn } = auth;
  const { isLoading, isAuthenticated } = useConvexAuth();
  const socket = useSocket();
  const isConnected = socket.connected;
  const drops = useDropsSince(useAttemptKey(auth), socket);
  const [retried, setRetried] = useState(false);
  const saidNo = isSignedIn === true && !isLoading && !isAuthenticated && isConnected;
  useEffect(() => {
    // A confirmation or a sign-out earns the next refusal its own quiet retry.
    if (isAuthenticated || isSignedIn !== true) setRetried(false);
    else if (saidNo && !retried) {
      setRetried(true);
      retryConvexSignIn();
    }
  }, [isAuthenticated, isSignedIn, saidNo, retried]);
  return readConvexSignIn({ isLoading, isAuthenticated, isConnected, retried, drops });
}

/**
 * One Sentry event each time the failure screen opens: a refused sign-in is our fault (an issuer or
 * a key out of step), and nobody would otherwise know it happened. The event names nobody and carries
 * no token — only that it happened, which is all the fix needs.
 */
export function reportSignInRefused(): void {
  if (!isConfigured.sentry) return;
  Sentry.captureException(new Error('Convex refused a signed-in session'), {
    tags: { gate: 'sign-in-refused' },
  });
}
