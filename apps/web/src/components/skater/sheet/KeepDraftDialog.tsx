import { DELETE_WITH_PINS_WORDS } from '@skating/core';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/kit/alert-dialog';
import { Button } from '@/components/kit/button';
import { INK_PRIMARY } from '../styles';
import { portalInto, SENT_LEAVE_WORDS } from './LeaveQuestion';

/**
 * *Keep this draft?*: closing a new report with something in it. The browser keeps it either way
 * unless they say otherwise, so it asks rather than assume they knew (founder, 2026-12-28).
 * Esc, and Back where Back closes what's over the page, are *Keep writing*.
 */
export function KeepDraftDialog({
  open,
  sent,
  pinsOut,
  photosNotKept,
  container,
  onWrite,
  onKeep,
  onDiscard,
}: {
  open: boolean;
  /** The Post went out and its answer never came. */
  sent: boolean;
  /** This post's open water or thin ice is on the map already (B07). */
  pinsOut: boolean;
  /** The browser keeps the words, and couldn't keep the photos. */
  photosNotKept: boolean;
  /** The sheet's frame: the question opens inside it, or it sits behind. */
  container: HTMLElement | null;
  onWrite: () => void;
  onKeep: () => void;
  onDiscard: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onWrite()}>
      <AlertDialogContent
        data-slot="keep-draft-dialog"
        layer="top"
        className="md:w-[30rem]"
        {...portalInto(container)}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Keep this draft?</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogBody className="flex flex-col gap-(--space-2)">
          <p className="m-0 text-row text-fg1">
            We’ll hold on to it on this device so you can pick it up later.
          </p>
          {photosNotKept ? (
            <p className="m-0 text-row text-fg1">
              This browser won’t keep its photos if the page reloads, though.
            </p>
          ) : null}
          {sent ? <p className="m-0 text-row text-fg1">{SENT_LEAVE_WORDS}</p> : null}
          {pinsOut ? <p className="m-0 text-row text-fg1">{DELETE_WITH_PINS_WORDS}</p> : null}
        </AlertDialogBody>
        <AlertDialogFooter className="[&>span]:flex-wrap [&>span]:justify-end">
          <AlertDialogCancel data-attr="keep-draft-write">Keep writing</AlertDialogCancel>
          <Button data-attr="keep-draft-discard" onClick={onDiscard}>
            Discard
          </Button>
          <AlertDialogAction data-attr="keep-draft-keep" className={INK_PRIMARY} onClick={onKeep}>
            Keep draft
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
