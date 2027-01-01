import { useAuth } from '@clerk/tanstack-react-start';
import { isClerkAPIResponseError } from '@clerk/tanstack-react-start/errors';
import * as Sentry from '@sentry/tanstackstart-react';
import {
  type ConvexSignIn,
  readConvexSignIn,
  type SocketSnapshot,
  socketDropsSince,
} from '@skating/core';
import { useConvex, useConvexAuth } from 'convex/react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { isConfigured } from './env';
import { refuse, signedInHere, staysTheirs } from './startAfresh';

/**
 * Whether Convex accepted the Clerk sign-in, for the gate (core's `readConvexSignIn`, which says why
 * Convex's own state can't be read raw). Three pieces, one per place they have to live:
 *
 * - **`useAuthForConvex`** is the `useAuth` handed to `ConvexProviderWithClerk`. It is Clerk's, except
 *   that for one render at the start of each Clerk session — and of each retry — it reports Clerk as
 *   still loading. That is the one input that makes Convex's provider drop what it last knew and start
 *   again from "loading", so a fresh sign-in or sign-up never reads, for a moment, as the previous
 *   sign-out's `false` (which is exactly what a refusal looks like), and a retry asks for a new token.
 * - **`retryConvexSignIn`** starts such a render for the failure screen's *Try again* (the gate's one
 *   quiet retry starts the same render, without counting as a press). No reload, so the page and the URL stay.
 * - **`useConvexSignIn`** is the gate's read: Convex's answer, the socket (up or down, and how often
 *   it has dropped since this attempt began, while Convex hasn't confirmed), whether this attempt is a
 *   press of *Try again*, and the quiet retry.
 *
 * The phone has the same three (`apps/mobile/src/lib/convexSignIn.ts`); only the Clerk and Sentry
 * packages differ.
 */

let attempt = 0;
/** The attempt a *Try again* press started, or -1: a press, not the quiet retry, earns the short count. */
let pressedAt = -1;
const listeners = new Set<() => void>();
const notify = () => {
  for (const onChange of listeners) onChange();
};
const subscribeAttempt = (onChange: () => void) => {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
};
const readAttempt = () => attempt;
const readPressed = () => pressedAt;

/** Asks Convex for the sign-in again, with a fresh token from Clerk: the failure screen's *Try again*. */
export function retryConvexSignIn(): void {
  attempt += 1;
  pressedAt = attempt;
  notify();
}

/** The gate's quiet retry: the same new start, but not a press. */
function retryQuietly(): void {
  attempt += 1;
  notify();
}

/** A confirmation or a sign-out: the next attempt is a first one again. */
function forgetPress(): void {
  if (pressedAt === -1) return;
  pressedAt = -1;
  notify();
}

type ClerkAuth = ReturnType<typeof useAuth>;

/** Names the current sign-in attempt: this Clerk session, this retry. `null` while signed out. */
function useAttemptKey(auth: ClerkAuth): string | null {
  const tries = useSyncExternalStore(subscribeAttempt, readAttempt, readAttempt);
  return auth.isLoaded && auth.isSignedIn ? `${auth.sessionId}#${tries}` : null;
}

/** How long before Clerk is asked again for a token it couldn't fetch, if the browser says nothing. */
const ASK_AGAIN_MS = 10_000;
/** Clerk's answers that are about the moment, not the person: too slow, too early, too many. */
const NOT_NOW = new Set([408, 425, 429]);

/**
 * Clerk itself saying no: this session is over, or this person is refused. Nothing else is: with no way
 * to it Clerk throws a plain `Error` after nearly three minutes of its own tries, if the browser thinks
 * it has a network, and a hotel's sign-in page where its answer should be is a `SyntaxError`.
 */
function clerkSaidNo(error: unknown): boolean {
  if (!isClerkAPIResponseError(error)) return false;
  const { status, errors } = error;
  const answered = status >= 400 && status < 500 && !NOT_NOW.has(status) && errors.length > 0;
  return answered && errors[0]?.code !== 'requires_captcha';
}

/** The browser finding a network again, or `ASK_AGAIN_MS`: it can be wrong about having none. */
function nextChance(): Promise<void> {
  return new Promise((resolve) => {
    const go = () => {
      clearTimeout(timer);
      window.removeEventListener('online', go);
      resolve();
    };
    const timer = setTimeout(go, ASK_AGAIN_MS);
    window.addEventListener('online', go);
  });
}

/** Whose token it is. Clerk hands out the current person's, even to an ask the last one left behind. */
function isFor(token: string, userId: string | null | undefined): boolean {
  try {
    const claims = (token.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(claims)).sub === userId;
  } catch {
    return true; // Not one we can read: the server's to judge.
  }
}

/**
 * A token for Convex, however long the network is gone. Convex asks for a new one every minute, and takes
 * "none" for a sign-out: when the signal came back it sent everything that was waiting as nobody, and the
 * server refused it. Left without an answer it keeps the sign-in it has, which the server turns away with
 * everything behind it until the new one arrives.
 *
 * So once there's been one, it's never told "none". If that's so, the person has left, and the page starts
 * afresh (`lib/startAfresh`); this goes on asking until it does.
 */
async function tokenOnceHeard(ask: () => Promise<string | null>): Promise<string> {
  for (;;) {
    try {
      const token = await ask();
      if (token !== null) return token;
    } catch (error) {
      if (clerkSaidNo(error)) refuse();
    }
    await nextChance();
  }
}

/**
 * Clerk's `useAuth`, made to start Convex afresh for every session and every retry, and, once it has had
 * a token, never to answer "none" (`tokenOnceHeard`). Before that it answers what Clerk does: there's
 * nothing waiting, and the gate's own screens say that the sign-in didn't work.
 *
 * And never to name anybody but the first person it named: from the first render that Clerk says otherwise,
 * or says nothing, Convex is told what it was told before.
 */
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
  // On the fresh render too: Convex's provider keeps the first `getToken` it sees of a session.
  const heard = useRef<string | null>(null);
  const answer: ClerkAuth = {
    ...auth,
    getToken: async (options) => {
      const ask = () => auth.getToken(options);
      const asked = `${auth.sessionId}#${attempt}`;
      const again = heard.current === asked;
      const theirs = async () => {
        const token = await ask();
        return token !== null && isFor(token, auth.userId) ? token : null;
      };
      const token = await (again ? tokenOnceHeard(theirs) : theirs());
      if (token === null || !auth.userId) return token;
      heard.current = asked;
      signedInHere(auth.userId);
      return token;
    },
  };
  const before = useRef(answer);
  if (!staysTheirs(auth)) return before.current;
  before.current = answer;
  return fresh ? ({ ...answer, isLoaded: false, isSignedIn: undefined } as ClerkAuth) : answer;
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
 * the attempt started, so *Try again* (a new key) starts a new count. `key` is null while signed out
 * and once Convex has confirmed, which drops the starting point: a session that stops confirming
 * counts from then, never from drops it rode out while confirmed. 0 on an attempt's first render,
 * before its starting point is set.
 */
function useDropsSince(key: string | null, socket: SocketSnapshot): number {
  const [start, setStart] = useState<(SocketSnapshot & { key: string }) | null>(null);
  const started = start !== null && start.key === key;
  useEffect(() => {
    if (key === null) setStart(null);
    else if (!started) setStart({ key, ...socket });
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
  const attemptKey = useAttemptKey(auth);
  const drops = useDropsSince(isAuthenticated ? null : attemptKey, socket);
  const tries = useSyncExternalStore(subscribeAttempt, readAttempt, readAttempt);
  const afterTryAgain = useSyncExternalStore(subscribeAttempt, readPressed, readPressed) === tries;
  const [retried, setRetried] = useState(false);
  const saidNo = isSignedIn === true && !isLoading && !isAuthenticated && isConnected;
  useEffect(() => {
    // A confirmation or a sign-out earns the next refusal its own quiet retry.
    if (isAuthenticated || isSignedIn !== true) {
      setRetried(false);
      forgetPress();
    } else if (saidNo && !retried) {
      setRetried(true);
      retryQuietly();
    }
  }, [isAuthenticated, isSignedIn, saidNo, retried]);
  return readConvexSignIn({
    isLoading,
    isAuthenticated,
    isConnected,
    retried,
    drops,
    afterTryAgain,
  });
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
