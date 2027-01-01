import { api } from '@skating/convex/api';
import { useConvex } from 'convex/react';
import { useEffect, useState } from 'react';
import { peekVisitorPath } from '../../../lib/returnPath';

/** What a visitor sent to sign in was on their way to, in a word, read off the address alone. */
export type GoingToKind = 'report' | 'lake' | 'hazard' | 'bounty' | 'page';

/**
 * Where a visitor was going: its kind, and for a report, its lake's name once the server has said it
 * (D672). Only a report anyone signed in may read has one. Everything else, a hidden report and a
 * mistyped link alike, is its kind alone, so the card tells nobody whether the thing exists.
 */
export interface GoingTo {
  kind: GoingToKind;
  lake?: string;
}

const KINDS: ReadonlyArray<readonly [prefix: string, kind: GoingToKind]> = [
  ['/report/', 'report'],
  ['/water/', 'lake'],
  ['/hazard/', 'hazard'],
  ['/bounty/', 'bounty'],
];

export function goingToOf(path: string): GoingToKind {
  return KINDS.find(([prefix]) => path.startsWith(prefix))?.[1] ?? 'page';
}

/** The report a path is for, as its address has it, or `null`. */
export function reportIdOf(path: string): string | null {
  return /^\/report\/([^/?#]+)/.exec(path)?.[1] ?? null;
}

/** The line the cards open with when a shared link brought someone here. */
export function goingToLine(mode: 'sign-in' | 'sign-up', { kind, lake }: GoingTo): string {
  const thing = lake === undefined ? kind : `${kind} about ${lake}`;
  return mode === 'sign-in'
    ? `Sign in or create an account to see this ${thing}.`
    : `Create an account to see this ${thing}.`;
}

/**
 * What the visitor was on their way to, or `null`. Read after the first draw, which the server's has
 * to match and the server can't know, and once: signing in hands the page to its owner
 * (`claimReturnPath`), and the line shouldn't blink out as that happens. A report's lake is asked for
 * once too, and a call that fails leaves the line as it was.
 */
export function useGoingTo(): GoingTo | null {
  const convex = useConvex();
  const [to, setTo] = useState<GoingTo | null>(null);
  useEffect(() => {
    const path = peekVisitorPath();
    if (path === null) return;
    const kind = goingToOf(path);
    setTo({ kind });
    const reportId = reportIdOf(path);
    // No client only where a card is drawn by itself, in a test.
    if (reportId === null || !convex) return;
    let gone = false;
    const ask = async () => {
      try {
        const lake = await convex.query(api.reports.lakeOfLink, { reportId });
        if (!gone && typeof lake === 'string') setTo({ kind, lake });
      } catch {
        // The line is right without it, and the way in below it has nothing to do with it.
      }
    };
    void ask();
    return () => {
      gone = true;
    };
  }, [convex]);
  return to;
}
