import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/kit/alert-dialog';
import { Button } from '@/components/kit/button';
import { TICKET_WORDS as W } from './ticketWords';

/**
 * How many conversations one press takes, as `supportErase.scope` answers it, and whether it is one
 * only because the email's sender couldn't be confirmed.
 */
export type EraseScope = { conversations: number; capped: boolean; senderUnconfirmed: boolean };

/** What the confirm draws before the count is read: one conversation. */
const ONE: EraseScope = { conversations: 1, capped: false, senderUnconfirmed: false };

/**
 * What the view needs to draw *Erase this conversation* and its confirm — the container binds it
 * (`TicketHandler`): whether the confirm is open, what it takes (`undefined` while that is read,
 * `null` once the server says there is nothing to erase), the press, and whether one is out.
 */
export type TicketEraseProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scope: EraseScope | null | undefined;
  onErase: () => void;
  erasing: boolean;
};

/**
 * **An admin's Erase**, at the side's foot (drawn only where the server's `can.erase` is `null`): the
 * lever, and the kit's confirm — destructive, so its action arms on the first press and acts on the
 * second, and a held ⏎ or ⌘⏎ counts once (the kit's own guards). Its title says how many
 * conversations go: one, or every one from the address — and, where it is one only because the
 * email's sender couldn't be confirmed, a line saying so. The action waits until that count is read.
 */
export function TicketErase({ open, onOpenChange, scope, onErase, erasing }: TicketEraseProps) {
  const taken = scope ?? ONE;
  return (
    <>
      <Button
        data-slot="ticket-erase"
        variant="outline"
        size="sm"
        disabled={erasing}
        onClick={() => onOpenChange(true)}
      >
        {W.erase}
      </Button>
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !erasing) onOpenChange(false);
        }}
      >
        <AlertDialogContent data-slot="ticket-erase-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{W.eraseTitle(taken.conversations, taken.capped)}</AlertDialogTitle>
            <AlertDialogDescription>
              {W.eraseBody(taken.conversations, taken.capped)}
              {taken.senderUnconfirmed && (
                <span data-slot="ticket-erase-unconfirmed" className="mt-2 block">
                  {W.eraseUnconfirmed}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={erasing} />
            <AlertDialogAction
              destructive
              data-slot="ticket-erase-action"
              waiting={scope == null}
              loading={erasing}
              onClick={onErase}
            >
              {W.eraseConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
