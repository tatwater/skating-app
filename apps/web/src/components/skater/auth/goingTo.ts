import { useEffect, useState } from 'react';
import { peekVisitorPath } from '../../../lib/returnPath';

/**
 * What a visitor sent to sign in was on their way to, in a word. Read off the address alone, never
 * looked up: the card would otherwise tell anyone with a link whether the thing exists.
 */
export type GoingTo = 'report' | 'lake' | 'hazard' | 'bounty' | 'page';

const KINDS: ReadonlyArray<readonly [prefix: string, kind: GoingTo]> = [
  ['/report/', 'report'],
  ['/water/', 'lake'],
  ['/hazard/', 'hazard'],
  ['/bounty/', 'bounty'],
];

export function goingToOf(path: string): GoingTo {
  return KINDS.find(([prefix]) => path.startsWith(prefix))?.[1] ?? 'page';
}

/** The line the cards open with when a shared link brought someone here. */
export function goingToLine(mode: 'sign-in' | 'sign-up', to: GoingTo): string {
  return mode === 'sign-in'
    ? `Sign in or create an account to see this ${to}.`
    : `Create an account to see this ${to}.`;
}

/**
 * What the visitor was on their way to, or `null`. Read after the first draw, which the server's has
 * to match and the server can't know, and once: signing in hands the page to its owner
 * (`claimReturnPath`), and the line shouldn't blink out as that happens.
 */
export function useGoingTo(): GoingTo | null {
  const [to, setTo] = useState<GoingTo | null>(null);
  useEffect(() => {
    const path = peekVisitorPath();
    if (path !== null) setTo(goingToOf(path));
  }, []);
  return to;
}
