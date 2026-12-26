import { useClerk } from '@clerk/tanstack-react-start';
import { useCallback, useRef, useState } from 'react';
import type { CodeChannel } from './authFlow';

/**
 * **A code still on its way when the page went.** A phone drops a tab while someone is in Mail
 * reading the code, and the page they come back to is a new one. Clerk still holds the attempt, its
 * address and its unspent code (its own cookie, its own server), so the card goes back to the code
 * step instead of throwing the attempt away and asking for the address again.
 *
 * **Only the attempt this tab was on.** The tab keeps the attempt's id while it is on the code step
 * and nothing else: never the address, never the code. An attempt with another id isn't taken up,
 * and neither is one this tab let go of (*Use a different email*: Clerk's `reset()` forgets it in
 * the page alone, so a reload would bring it back). A new tab starts at step 1, so nobody opening
 * Gli on a shared computer meets the last person's address.
 */

/** The code an attempt is waiting for: how it was sent, and the address or number Clerk has. */
export interface HeldCode {
  channel: CodeChannel;
  to: string;
}

const KEY = 'gli:code-step';

/** This tab is on the code step of the attempt `id`. */
export function noteCodeStep(id: string | undefined): void {
  if (!id) return;
  try {
    window.sessionStorage.setItem(KEY, id);
  } catch {
    // Storage refused: a reload starts at step 1, as it always did.
  }
}

/** This tab has left the code step. */
export function forgetCodeStep(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was kept either.
  }
}

function notedCodeStep(): string | null {
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

interface CodeVerification {
  status: string | null;
  strategy?: string | null;
  expireAt?: Date | null;
}

const CHANNELS: Readonly<Record<string, CodeChannel>> = {
  email_code: 'email',
  phone_code: 'phone',
};

/**
 * How a code that can still be typed was sent, else `null`. Clerk says `expired`, `failed` or
 * `verified` for one that's spent; its expiry is read too, since it may have passed since Clerk last
 * answered. One without an expiry can't be told from an old one, so it isn't waited for.
 */
function waitingOn(verification: CodeVerification | null, now: number): CodeChannel | null {
  if (verification?.status !== 'unverified') return null;
  if (!verification.expireAt || verification.expireAt.getTime() <= now) return null;
  return CHANNELS[verification.strategy ?? ''] ?? null;
}

/** The code this tab's sign-in is waiting for, if Clerk still holds it. */
export function heldSignIn(
  signIn: {
    id?: string;
    status: string | null;
    identifier: string | null;
    firstFactorVerification: CodeVerification | null;
  },
  now = Date.now(),
): HeldCode | null {
  if (!signIn.id || signIn.id !== notedCodeStep()) return null;
  if (signIn.status !== 'needs_first_factor' || !signIn.identifier) return null;
  const channel = waitingOn(signIn.firstFactorVerification, now);
  return channel && { channel, to: signIn.identifier };
}

/** The same for a sign-up, which starts with an email alone. */
export function heldSignUp(
  signUp: {
    id?: string;
    status: string | null;
    emailAddress: string | null;
    verifications: { emailAddress: CodeVerification | null };
  },
  now = Date.now(),
): HeldCode | null {
  if (!signUp.id || signUp.id !== notedCodeStep()) return null;
  if (signUp.status !== 'missing_requirements' || !signUp.emailAddress) return null;
  const channel = waitingOn(signUp.verifications.emailAddress, now);
  return channel === 'email' ? { channel, to: signUp.emailAddress } : null;
}

/**
 * The code this card can go back to, read once, on the render Clerk's own attempt arrives with:
 * `useSocialStart` lets go of an attempt left from before in that render's effects, so it has to be
 * told by then to keep this one. `letGo` gives it up, and the social buttons get their fresh attempt.
 */
export function useHeldCode(read: () => HeldCode | null): {
  held: HeldCode | null;
  letGo: () => void;
} {
  const { loaded } = useClerk();
  const found = useRef<HeldCode | null | undefined>(undefined);
  if (loaded && found.current === undefined) found.current = read();
  const [gone, setGone] = useState(false);
  const letGo = useCallback(() => {
    forgetCodeStep();
    setGone(true);
  }, []);
  return { held: gone ? null : (found.current ?? null), letGo };
}
