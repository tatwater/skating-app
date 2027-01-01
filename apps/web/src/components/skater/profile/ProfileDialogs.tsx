import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBan } from '@fortawesome/sharp-light-svg-icons';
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
import { FormLine } from '../auth/SystemStage';

/**
 * Block (6.4), over someone's profile: a dialog in component state, never the URL. It says what a person
 * blocking someone most needs to know: whether they're told, what they can still do, and that their ice
 * reports stay on the map (D3). Block is red: it takes something away.
 */

/** `failed`: no answer came. What the server says no with is a toast, and the dialog is `idle` again. */
export type DialogState = 'idle' | 'busy' | 'failed';

export function BlockDialog({
  name,
  open,
  state,
  onOpenChange,
  onConfirm,
  container,
}: {
  name: string;
  open: boolean;
  state: DialogState;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  container?: HTMLElement | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent container={container} data-attr="profile-block-dialog">
        <DialogHeader>
          <DialogTitle className="ph-no-capture">Block {name}?</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <DialogDescription className="text-fg1 text-row">
            You won’t see each other’s profiles or comments. Their ice reports stay on the map — a
            block never removes safety information. You can undo this in Settings.
          </DialogDescription>
          {state === 'failed' && (
            <FormLine>The block didn’t go through. Check your connection and try again.</FormLine>
          )}
        </DialogBody>
        <DialogFooter>
          <DialogClose render={<Button />}>Cancel</DialogClose>
          <Button
            variant="danger"
            armed
            loading={state === 'busy'}
            onClick={onConfirm}
            data-attr="profile-block-confirm"
          >
            <FontAwesomeIcon icon={faBan} aria-hidden="true" />
            Block
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
