import type { PostDraft, PostSheet } from '@skating/core';
import { useCallback, useRef, useState } from 'react';

import { anythingSending, useAnythingSending } from '@/lib/sends';
import { useSignOut } from '@/lib/sheetOwner';
import { readStoredSheet, useSheet, useSheetAttempt } from '@/lib/sheetStore';
import { noWayToSignOut } from '@/lib/startAfresh';
import { askOtherTabs } from '@/lib/unsavedElsewhere';

import {
  type SignOutDialogProps,
  type SignOutRisk,
  type UnsentDraft,
  unsentDraft,
} from './SignOutGuard';

/**
 * The open sheet if this page holds one, else the stored copy a reload left for this account —
 * signing out from Settings after a refresh still has a draft to lose.
 */
function currentDraft(sheet: PostSheet | null, attempt: PostDraft | null): UnsentDraft | null {
  if (sheet !== null) return unsentDraft(sheet, attempt);
  const stored = readStoredSheet(Date.now());
  return stored === null ? null : unsentDraft(stored.sheet, stored.attempt);
}

/**
 * Sign out, asking first when something they sent would go with it, unsent (`lib/sends`), or a draft
 * would: this tab's, the stored one, or another tab's (`askOtherTabs`: an edit of a published report lives
 * only in its tab's memory, and the session ending takes it there too). `request` signs out once nothing
 * would be lost — after the other tabs' bounded wait — and otherwise opens the confirm, whose props are
 * `dialog`. `onFailed` hears that Clerk didn't answer (the console says so in a toast; the skater app
 * passes nothing, as before). `onLeaving` hears that a sign-out is beginning: not one still asked about,
 * canceled, or refused for want of a connection.
 */
export function useGuardedSignOut({
  onFailed,
  onLeaving,
}: {
  onFailed?: () => void;
  onLeaving?: () => void;
} = {}): {
  request: () => void;
  open: boolean;
  dialog: Omit<SignOutDialogProps, 'onOpenDraft'>;
} {
  const signOut = useSignOut();
  const sheet = useSheet();
  const attempt = useSheetAttempt();
  const [draft, setDraft] = useState<SignOutRisk | null>(null);
  // As it is now: what was waiting can go through while they're being asked.
  const waiting = useAnythingSending();
  if (draft !== null && 'waiting' in draft && !waiting) setDraft(null);
  /** An ask of the other tabs is out: a second press waits for it, never asks twice. */
  const asking = useRef(false);
  const [busy, setBusy] = useState(false);

  const out = useCallback(async () => {
    setBusy(true);
    if (!noWayToSignOut()) onLeaving?.();
    try {
      await signOut();
    } catch {
      // Clerk didn't answer: still signed in, which the page says in place of itself (`LeavingPage`).
      onFailed?.();
    } finally {
      setBusy(false);
    }
  }, [signOut, onFailed, onLeaving]);

  const request = useCallback(() => {
    // Nothing to ask about: `signOut` only says that it can't be done now.
    if (noWayToSignOut()) {
      void out();
      return;
    }
    const found = currentDraft(sheet, attempt);
    if (found !== null) {
      setDraft(found);
      return;
    }
    if (asking.current) return;
    asking.current = true;
    void askOtherTabs().then((answer) => {
      asking.current = false;
      if (answer !== 'none') setDraft({ elsewhere: answer });
      else if (anythingSending()) setDraft({ waiting: true });
      else void out();
    });
  }, [sheet, attempt, out]);

  return {
    request,
    open: draft !== null,
    dialog: {
      draft,
      waiting,
      busy,
      onOpenChange: (open) => {
        if (!open) setDraft(null);
      },
      onSignOut: () => void out(),
    },
  };
}
