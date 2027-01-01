import { useRef } from 'react';
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/kit/alert-dialog';
import { Button } from '@/components/kit/button';
import { INK_PRIMARY } from '../styles';
import { portalInto } from './LeaveQuestion';

/**
 * What a sheet asks before a lake comes off a post, or before the one it has is changed. The keyboard
 * starts on the button that keeps the report (`LeaveQuestion` too): Delete on a tab and then Enter, with
 * nothing read, takes nothing away.
 */
export function RemoveLakeDialog({
  open,
  lake,
  changing,
  says,
  pinsStay,
  container,
  onRemove,
  onKeep,
  finalFocus,
}: {
  open: boolean;
  lake: string;
  /** The post's only lake: it's the lake that changes, and the report stays. */
  changing: boolean;
  says: string;
  /** What's said of hazards already on the map, where there are any. */
  pinsStay: string | null;
  container: HTMLElement | null | undefined;
  onRemove: () => void;
  onKeep: () => void;
  finalFocus?: () => HTMLElement | boolean;
}) {
  const keeps = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onKeep()}>
      <AlertDialogContent
        {...portalInto(container)}
        initialFocus={keeps}
        {...(finalFocus ? { finalFocus } : {})}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{changing ? 'Change the lake?' : `Remove ${lake}?`}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogBody>
          <p className="m-0 text-row text-fg1">{says}</p>
          {pinsStay !== null ? <p className="m-0 mt-2 text-row text-fg1">{pinsStay}</p> : null}
        </AlertDialogBody>
        <AlertDialogFooter>
          <Button data-attr="remove-lake-confirm" onClick={onRemove}>
            {changing ? 'Change lake' : 'Remove'}
          </Button>
          <AlertDialogCancel ref={keeps} className={INK_PRIMARY}>
            Keep it
          </AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
