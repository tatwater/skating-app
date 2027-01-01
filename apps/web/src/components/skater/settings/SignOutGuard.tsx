import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowRightFromBracket } from '@fortawesome/sharp-light-svg-icons';
import { type PostDraft, type PostSheet, sheetLabel } from '@skating/core';
import { useState } from 'react';

import { SIGN_OUT_WORDS } from '@/lib/account';
import { holdsUnsentWork } from '@/lib/unsavedElsewhere';

import { Button } from '../../kit/button';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../kit/dialog';

/**
 * Signing out with a report still unsent (7.15). The report sheet is a local draft from its first
 * keystroke (Review 3), and `useSignOut` forgets it — the author is leaving this browser and what
 * they wrote leaves with them. Today that happened without a word; now it asks first.
 */

/** The draft a sign-out would discard: which lake(s), and when it was started. */
export interface UnsentDraft {
  label: string;
  openedAtMs: number;
  /** `new`, or the report being edited — what `?post=` reopens. */
  post: string;
}

/**
 * Is there something a sign-out would lose? A sheet the author has written in (`dirty`), or one
 * with an attempt that hasn't gone out. A sheet opened and left untouched loses nothing worth
 * asking about; a saved, untouched sheet isn't dirty either.
 */
export function unsentDraft(
  sheet: PostSheet | null,
  attempt: PostDraft | null,
): UnsentDraft | null {
  if (sheet === null || !holdsUnsentWork(sheet, attempt)) return null;
  return {
    label: sheetLabel(sheet),
    openedAtMs: sheet.openedAtMs,
    post: sheet.mode.kind === 'edit' ? sheet.mode.reportId : 'new',
  };
}

/** "today at 11:52 AM", "yesterday at 4:05 PM", "on January 14 at 9:00 AM" — in the reader's zone. */
export function startedLabel(openedAtMs: number, now: number, timeZone?: string): string {
  const zone = timeZone ? { timeZone } : {};
  const day = (ms: number) =>
    new Date(ms).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      ...zone,
    });
  const clock = new Date(openedAtMs).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    ...zone,
  });
  if (day(openedAtMs) === day(now)) return `today at ${clock}`;
  if (day(openedAtMs) === day(now - 86_400_000)) return `yesterday at ${clock}`;
  const date = new Date(openedAtMs).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    ...zone,
  });
  return `on ${date} at ${clock}`;
}

/**
 * What a sign-out would lose: this tab's draft (or the stored one), or work another tab holds —
 * `held` when a tab said so, `unknown` when this browser can't ask its tabs (a warning, never silence).
 */
export type SignOutRisk =
  | UnsentDraft
  | { elsewhere: 'held' | 'unknown' }
  /** Nothing half-written, but something sent that hasn't gone out (`lib/sends`). */
  | { waiting: true };

export interface SignOutDialogProps {
  draft: SignOutRisk | null;
  /** Something they sent is still waiting too: it goes with them. */
  waiting?: boolean;
  busy: boolean;
  /** For the "started …" words; the test pins it. */
  now?: number;
  onOpenChange: (open: boolean) => void;
  onSignOut: () => void;
  /** Left out where there's nowhere to open one. */
  onOpenDraft?: (draft: UnsentDraft) => void;
  container?: HTMLElement | null;
}

const UNSENT_WORDS =
  'Something you sent hasn’t gone through yet. If you sign out now, it won’t be sent.';
const UNSENT_TOO_WORDS =
  'Something you sent hasn’t gone through yet either. If you sign out now, it won’t be sent.';

/** 7.15: the question, what is lost, and the way back to the draft. */
export function SignOutDialog({
  draft,
  waiting = false,
  busy,
  now,
  onOpenChange,
  onSignOut,
  onOpenDraft,
  container,
}: SignOutDialogProps) {
  // What was asked stays drawn while the dialog fades out, so it doesn't change shape as it goes.
  const [shown, setShown] = useState<SignOutRisk | null>(draft);
  if (draft !== null && draft !== shown) setShown(draft);
  const risk = draft ?? shown;
  const elsewhere = risk !== null && 'elsewhere' in risk ? risk.elsewhere : null;
  const local = risk !== null && 'label' in risk ? risk : null;
  const onlyWaiting = risk !== null && 'waiting' in risk;
  return (
    <Dialog open={draft !== null} onOpenChange={onOpenChange}>
      <DialogContent container={container} data-attr="sign-out-guard">
        <DialogHeader>
          <DialogTitle>
            {onlyWaiting ? 'Sign out before it’s sent?' : 'Sign out and discard your draft?'}
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          {elsewhere !== null && (
            <DialogDescription className="text-fg1 text-row">
              {SIGN_OUT_WORDS.elsewhere[elsewhere]}
            </DialogDescription>
          )}
          {local !== null && (
            <DialogDescription className="ph-no-capture text-fg1 text-row">
              You have an unsent report on {local.label}, started{' '}
              {startedLabel(local.openedAtMs, now ?? Date.now())}. It lives only in this browser, so
              signing out discards it.
            </DialogDescription>
          )}
          {(onlyWaiting || waiting) && (
            <DialogDescription className="text-fg1 text-row">
              {onlyWaiting ? UNSENT_WORDS : UNSENT_TOO_WORDS}
            </DialogDescription>
          )}
        </DialogBody>
        <DialogFooter
          note={
            // Work in another tab is opened there; this tab has nothing to open.
            local !== null && onOpenDraft !== undefined ? (
              <Button
                onClick={() => draft !== null && onOpenDraft(local)}
                data-attr="sign-out-guard-open-draft"
              >
                Open the draft
              </Button>
            ) : undefined
          }
        >
          <DialogClose render={<Button />}>Cancel</DialogClose>
          <Button
            variant="danger"
            armed
            loading={busy}
            onClick={onSignOut}
            data-attr="sign-out-guard-confirm"
          >
            <FontAwesomeIcon icon={faArrowRightFromBracket} aria-hidden="true" />
            Sign out
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
