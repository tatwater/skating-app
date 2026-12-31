import { type ReactNode, useRef } from 'react';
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
import { INK_PRIMARY } from '../styles';

/** Said of a Post that went out with no answer, whatever leaving it is about to do. */
export const SENT_LEAVE_WORDS =
  'This post may already be up. Check your profile before posting it again.';

/**
 * Where the sheet's own questions open: inside its frame when there is one. Never a `null` container
 * — Base UI reads that as "not mounted yet" and draws nothing.
 */
export const portalInto = (container: HTMLElement | null | undefined) =>
  container ? { container } : {};

/**
 * What a sheet asks before it throws work away: the question, what goes, and two ways to answer, the
 * one that keeps the work the stronger, and where the keyboard starts: Enter pressed without reading
 * throws nothing away. The report's own (`LeaveDialog`) and a hazard's both ask it.
 */
export function LeaveQuestion({
  open,
  title,
  leave,
  keep = 'Keep writing',
  container,
  onKeep,
  onLeave,
  children,
}: {
  open: boolean;
  title: string;
  /** The answer that throws it away, as its button says it. */
  leave: string;
  keep?: string;
  /** The sheet's frame: over the sheet the question has to open inside it, or it sits behind. */
  container?: HTMLElement | null | undefined;
  onKeep: () => void;
  onLeave: () => void;
  children: ReactNode;
}) {
  const keeps = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onKeep()}>
      {/* On top: the host asks it over whatever is up, a hazard stacked on the sheet included. */}
      <AlertDialogContent
        data-slot="leave-dialog"
        layer="top"
        initialFocus={keeps}
        {...portalInto(container)}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogBody>{children}</AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogAction data-attr="leave-confirm" onClick={onLeave}>
            {leave}
          </AlertDialogAction>
          <AlertDialogCancel ref={keeps} data-attr="leave-keep" className={INK_PRIMARY}>
            {keep}
          </AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
