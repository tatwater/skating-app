/**
 * Who the open report sheet belongs to (PR #77 review), wired to Clerk — the two hooks that keep one
 * account's half-written Post from reaching the next account on a shared browser. The rules
 * themselves are `sheetStore`'s; this is only where the account comes from.
 */

import { useAuth } from '@clerk/tanstack-react-start';
import { useCallback, useEffect } from 'react';
import { bindAccountOwner, forgetAccountScoped } from './accountScoped';
import { bootAsSignedOut } from './boot';
import { noteSigningOut, signOutFailed } from './returnPath';
import { bindSheetOwner, forgetSheet, getSheet, getSheetAttempt } from './sheetStore';
import {
  hearTabsSigningOut,
  sayStillSignedIn,
  tellTabsSigningOut,
  tellTabsStillHere,
} from './signedOutHere';
import { notSignedOut, noWayToSignOut, startAfresh, startSigningOut } from './startAfresh';
import { answerUnsavedAsks, holdsUnsentWork } from './unsavedElsewhere';

/**
 * Bind the sheet to the signed-in Clerk user — `null` when signed out. Mounted once, in `AuthGate`,
 * which every route renders under; it waits for Clerk to load, so a page load never reads as a
 * sign-out.
 */
export function useSheetOwnerBinding(): void {
  const { isLoaded, isSignedIn, userId } = useAuth();
  useEffect(() => {
    if (!isLoaded) return;
    const owner = isSignedIn ? (userId ?? null) : null;
    bindSheetOwner(owner);
    // The in-memory stores a person owns (a ticket's unsent reply) go with a change of person.
    bindAccountOwner(owner);
  }, [isLoaded, isSignedIn, userId]);
  // Another tab signing out asks whether this one holds unsent work; it answers, nothing more.
  useEffect(() => answerUnsavedAsks(() => holdsUnsentWork(getSheet(), getSheetAttempt())), []);
  // A *Sign out* pressed in another tab ends this one's session too, and isn't news here.
  useEffect(() => hearTabsSigningOut(), []);
}

/**
 * Clerk's sign-out, with the sheet — and every in-memory store the person owns (`accountScoped`: a
 * ticket's unsent reply) — forgotten first: someone signing out is leaving this browser, and what they
 * were writing leaves with them, as does a page they were on their way to (`lib/returnPath`). Every
 * *Sign out* button goes through this. It also says, to this browser's other tabs and to its next load,
 * that the session ended by hand (`lib/signedOutHere`), so none of them explains it. Then the page starts
 * afresh (`lib/startAfresh`), where Clerk has left it: at home.
 *
 * With no connection none of that begins: clerk-js would say it was done, unheard. It says so instead.
 */
export function useSignOut(): () => Promise<void> {
  const { signOut, sessionId, userId } = useAuth();
  return useCallback(async () => {
    if (noWayToSignOut()) {
      sayStillSignedIn('offline');
      return;
    }
    forgetSheet();
    forgetAccountScoped();
    noteSigningOut();
    bootAsSignedOut();
    if (sessionId) tellTabsSigningOut(sessionId);
    startSigningOut(userId, sessionId);
    try {
      await signOut();
      startAfresh();
    } catch (error) {
      notSignedOut();
      signOutFailed();
      if (sessionId) tellTabsStillHere(sessionId);
      throw error;
    }
  }, [signOut, sessionId, userId]);
}
