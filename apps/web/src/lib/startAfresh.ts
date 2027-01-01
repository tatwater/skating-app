import { useSyncExternalStore } from 'react';

import { forgetClientsForTests, heldClients } from './convexClient';

/**
 * **When whoever is signed in leaves, the page starts afresh**: their own *Sign out*, a session ended
 * elsewhere, somebody else signing in from another tab. Convex's client keeps what it couldn't send,
 * whoever is there next, and would send it as them; and a dozen things in the page's memory (what the map
 * is reading, what's being sent) are the last person's too. A full load clears the lot.
 *
 * In order, so that nothing of theirs goes out as anybody else, nor as nobody, whatever happens after:
 *
 * 1. Convex hears nothing more of who's signed in (`staysTheirs`, for `useAuthForConvex`), from the first
 *    render that differs.
 * 2. Its connection is closed for good.
 * 3. The page is loaded again, once the gate has put the address where it belongs. Should that not happen,
 *    the gate draws nothing of the page any more, and says why (`LeavingPage`).
 *
 * "Whoever is signed in" is the one Convex has had a sign-in for on this page (`signedInHere`). So signing
 * in never reloads, nor does a page that finds on loading that the session is over. Clerk answering
 * nothing (`isLoaded` false) isn't a leaving either: clerk-js does that only while it signs out or moves to
 * another session, and until it has answered the page just holds still.
 */

/**
 * `refused`: Clerk won't have them, though it says they're signed in. A new page says so properly.
 * `signedOut`: *Sign out* was pressed, and Clerk says it's done. With no network it says so unheard.
 */
export type Leaving = 'signingOut' | 'notSignedOut' | 'signedOut' | 'refused' | 'left';

let here: string | null = null;
/** The sign-in that was last given a token, as `useAuthForConvex` names them. */
let heard: string | null = null;
let leaving: Leaving | null = null;
const listeners = new Set<() => void>();
const set = (now: Leaving) => {
  leaving = now;
  for (const onChange of listeners) onChange();
};
const subscribe = (onChange: () => void) => {
  listeners.add(onChange);
  return () => void listeners.delete(onChange);
};

export const useLeaving = (): Leaving | null =>
  useSyncExternalStore(
    subscribe,
    () => leaving,
    () => null,
  );

/** Convex has had this person's sign-in. */
export function signedInHere(person: string, signIn: string | null = heard): void {
  heard = signIn;
  // The providers tell theirs "nobody" whenever they go, as they do in a crash, and it would send what's
  // waiting as that. Nobody signed in, here, is another page's to say.
  for (const client of heldClients()) client.clearAuth = () => {};
  here ??= person;
}

/** Whether this sign-in has had one: the page's to remember, as a crash takes the providers with it. */
export const hadToken = (signIn: string): boolean => heard === signIn;

/** Whether what Clerk says is still about the person this page is for. */
export function staysTheirs(auth: {
  isLoaded: boolean;
  userId?: string | null | undefined;
}): boolean {
  return leaving === null && (here === null || (auth.isLoaded && auth.userId === here));
}

/** Whether `person` (`null`: nobody), now that Clerk has answered, isn't who was here. */
export const hasLeft = (person: string | null): boolean =>
  leaving === 'refused' || (here !== null && person !== here);

/** Clerk's own no to somebody whose sign-in it gave out a minute ago. */
export function refuse(): void {
  if (leaving === null) set('refused');
}

/**
 * Closes every connection for good. Not the client's own `close()`, after which any read still on the page
 * throws: the one beneath it, which then only has nothing to say. Convex's types leave that out.
 */
function hangUp(): void {
  for (const client of heldClients()) {
    void (client as unknown as { sync: { close: () => Promise<void> } }).sync.close();
  }
}

/**
 * *Sign out* can't be done now: no network, by the browser's word, and nothing connected either. A browser
 * that's wrong about its network still has a connection, and somebody there must be able to leave.
 */
export const noWayToSignOut = (): boolean =>
  typeof navigator !== 'undefined' &&
  !navigator.onLine &&
  !heldClients().some((client) => client.connectionState().isWebSocketConnected);

const PRESSED = 'gli-signing-out';

/** Who pressed *Sign out*, and in which session, for the next page to see whether it worked. */
function mark(pressed: { person: string; session: string } | null): void {
  try {
    if (pressed) window.sessionStorage.setItem(PRESSED, JSON.stringify(pressed));
    else window.sessionStorage.removeItem(PRESSED);
  } catch {
    // Nothing kept: the page comes up signed in, with nothing said.
  }
}

const pressedBefore = (): boolean => {
  try {
    return leaving === null && window.sessionStorage.getItem(PRESSED) !== null;
  } catch {
    return false;
  }
};

/** *Sign out* was pressed on the page before this one, and nobody has said yet whether it worked. */
export const useSignOutPending = (): boolean =>
  useSyncExternalStore(subscribe, pressedBefore, () => false);

/**
 * Whether the person signed in here pressed *Sign out* on the page before this one, and is still in that
 * very session: it didn't go through. Once, and only on Clerk's own word for who's here: the server's, which
 * a page starts with, can be a moment old. Signing in again is another session, and so is anybody else's.
 */
export function takeStillSignedIn(
  person: string | null,
  session: string | null | undefined,
): boolean {
  if (leaving !== null) return false;
  try {
    const kept = window.sessionStorage.getItem(PRESSED);
    if (kept === null) return false;
    mark(null);
    const was = JSON.parse(kept) as Record<string, unknown> | null;
    return !!session && was?.person === person && was.session === session;
  } catch {
    return false;
  }
}

/** *Sign out* was pressed: whatever Clerk answers, this page is over. */
export function startSigningOut(
  person: string | null | undefined,
  session?: string | null | undefined,
): void {
  if (leaving !== null) return;
  if (person) signedInHere(person);
  if (person && session) mark({ person, session });
  set('signingOut');
  hangUp();
}

/** Clerk couldn't be asked: they're still signed in. Not loaded again by itself, as there may be no network. */
export function notSignedOut(): void {
  if (leaving !== 'signingOut') return;
  // Said by this page.
  mark(null);
  set('notSignedOut');
}

const KEY = 'gli-started-afresh';
/**
 * A page that keeps finding its person gone must not load for ever: no more than this many times in this
 * long, and then only when it's pressed.
 */
export const MOST_LOADS = 3;
export const LOADS_WITHIN_MS = 10 * 60_000;

function read(): { at: number[]; signedOut: boolean } {
  const kept = JSON.parse(window.sessionStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
  const at = Array.isArray(kept.at) ? kept.at.filter((t) => typeof t === 'number') : [];
  return { at, signedOut: kept.signedOut === true };
}

/** Counts this load, or `false` when there have been too many, or no way to count them. */
function counted(signedOut: boolean): boolean {
  try {
    const now = Date.now();
    const at = read().at.filter((t) => t <= now && now - t < LOADS_WITHIN_MS);
    if (at.length >= MOST_LOADS) return false;
    window.sessionStorage.setItem(KEY, JSON.stringify({ at: [...at, now], signedOut }));
    return true;
  } catch {
    return false;
  }
}

/** Whether the page before this one was left by a session nobody here ended: said once, by the new one. */
export function takeSignedOut(): boolean {
  try {
    const { at, signedOut } = read();
    if (signedOut) window.sessionStorage.setItem(KEY, JSON.stringify({ at }));
    return signedOut;
  } catch {
    return false;
  }
}

/**
 * Before the load: the address is put right, and what was open goes, which on a phone steps back off an
 * entry of its own (`lib/backStack`). A load in the middle of that comes up at the old address, and
 * Chromium drops one that a step back comes after.
 */
export const SETTLES_MS = 300;

/** The browser's own, where a test can see it. */
export const page = {
  reload: () => window.location.reload(),
  /** Whether the site answers at all. The browser can think it has no network, and be wrong. */
  answers: async (): Promise<boolean> => {
    if (navigator.onLine) return true;
    try {
      await fetch('/favicon.ico', {
        method: 'HEAD',
        cache: 'no-store',
        signal: AbortSignal.timeout(ASK_AGAIN_MS),
      });
      return true;
    } catch {
      return false;
    }
  },
};

/** How long before something that couldn't be reached is tried again, if the browser says nothing. */
export const ASK_AGAIN_MS = 10_000;

/** The browser finding a network again, or `ASK_AGAIN_MS`: it can be wrong about having none. */
export function nextChance(): Promise<void> {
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

let unasked = false;
/**
 * Ahead of every "leave this page?", Convex's too. Chromium calls a window's listeners in the order they
 * were added, capturing or not, so this one is added as the module loads, before there's any client.
 */
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (event) => {
    if (unasked) event.stopImmediatePropagation();
  });
}

/** Loads the page again, without that question: nothing of theirs can be sent any more. */
export function loadAgain(): void {
  unasked = true;
  page.reload();
}

/**
 * They've left: the page starts afresh, at the address it has by then. `signedOut` when nobody in this
 * browser did it, for the next page to say. With no way to the site it waits for one: loading would leave
 * the browser's own error in its place.
 */
export function startAfresh({ signedOut = false } = {}): void {
  if (leaving === 'left' || leaving === 'signedOut') return;
  // Somebody pressed a button for this one, so it can't go round by itself.
  const pressed = leaving === 'signingOut';
  set(pressed ? 'signedOut' : 'left');
  hangUp();
  const load = async () => {
    while (!(await page.answers())) await nextChance();
    if (pressed || counted(signedOut)) loadAgain();
  };
  setTimeout(() => void load(), SETTLES_MS);
}

/** Test support: a page just loaded. */
export function resetAfreshForTests(): void {
  forgetClientsForTests();
  here = null;
  heard = null;
  leaving = null;
  unasked = false;
}
