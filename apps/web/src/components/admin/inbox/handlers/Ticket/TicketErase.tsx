import { useEffect, useState } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/kit/alert-dialog';
import { Button } from '@/components/kit/button';
import { CheckboxRow } from '@/components/kit/checkbox';
import { TICKET_WORDS as W } from './ticketWords';

/** One conversation's conditions: still open, and an appeal the July clear-out keeps. */
type Condition = { open: boolean; heldAppeal: boolean };

/**
 * What a press would take, as `supportErase.scope` answers it: the one pressed and its conditions;
 * the address's others, where the press may add them (how many, `capped` past 50, and how many of
 * those read are open or kept appeals); whether others exist that can't be offered because the
 * sender couldn't be confirmed; and how many of the address's conversations are kept for a legal
 * reason, which an Erase of the address leaves (absent from a server one deploy older).
 */
export type EraseScope = {
  pressed: Condition;
  others: { count: number; capped: boolean; open: number; heldAppeals: number } | null;
  othersNotOffered: boolean;
  othersKept?: { count: number; capped: boolean };
};

/** What the admin chose in the confirm: the press's arguments besides the ticket. */
export type EraseChoice = {
  includeAddress: boolean;
  confirmOpen: boolean;
  confirmHeldAppeal: boolean;
};

/** The conversations most a count names before it says "+". */
const COUNT_BOUND = 50;

/**
 * **Which confirmations a choice needs**, from the scope: an open conversation, or an appeal being
 * kept, in the one pressed, or — when the address is added — in its others, and both whenever the
 * others run past what was read (`capped`). The server asks the same of the press and refuses one
 * without them, so this only keeps the button from sending a press that would be refused.
 */
export function eraseNeeds(
  scope: EraseScope,
  includeAddress: boolean,
): { open: boolean; held: boolean; many: boolean } {
  const others = includeAddress ? scope.others : null;
  return {
    open: scope.pressed.open || (others !== null && (others.open > 0 || others.capped)),
    held:
      scope.pressed.heldAppeal || (others !== null && (others.heldAppeals > 0 || others.capped)),
    many: others !== null,
  };
}

/**
 * What the view needs to draw *Erase this conversation* and its confirm — the container binds it
 * (`TicketHandler`): whether the confirm is open, what a press would take (`undefined` while that is
 * read, `null` once the server says there is nothing to erase), the press, and whether one is out.
 */
export type TicketEraseProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scope: EraseScope | null | undefined;
  onErase: (choice: EraseChoice) => void;
  erasing: boolean;
};

/**
 * **An admin's Erase**, at the side's foot (drawn only where the server's `can.erase` is `null`): the
 * lever, and the kit's confirm — destructive, so its action arms on the first press and acts on the
 * second, and a held ⏎ or ⌘⏎ counts once (the kit's own guards).
 *
 * The confirm erases the conversation pressed. Where it offers the address's other conversations (an
 * email whose sender check passed), an unticked box adds them, with a sub-line when some are open or
 * appeals being kept; where it can't (the sender wasn't confirmed), a line says why. Then one required
 * box for each condition in what is selected — still open, an appeal being kept — and the action stays
 * off until each is ticked. Ticking the address box asks again which are needed, unticks every
 * confirmation already given (a yes for one set is never a yes for another), and disarms an
 * armed action, so its second press never erases more than its first was shown.
 */
export function TicketErase({ open, onOpenChange, scope, onErase, erasing }: TicketEraseProps) {
  const [includeAddress, setIncludeAddress] = useState(false);
  const [ackOpen, setAckOpen] = useState(false);
  const [ackHeld, setAckHeld] = useState(false);
  // Each opening starts unticked: a closed confirm forgets what was chosen in it.
  useEffect(() => {
    if (open) return;
    setIncludeAddress(false);
    setAckOpen(false);
    setAckHeld(false);
  }, [open]);

  const others = scope?.others ?? null;
  const adding = includeAddress && others !== null;
  const needs =
    scope != null ? eraseNeeds(scope, adding) : { open: false, held: false, many: false };
  const ready = scope != null && (!needs.open || ackOpen) && (!needs.held || ackHeld);
  const total = adding ? Math.min(1 + (others?.count ?? 0), COUNT_BOUND) : 1;
  const capped = adding && others?.capped === true;
  const hold =
    others !== null ? W.eraseOthersHold(others.open, others.heldAppeals, others.capped) : '';
  const kept = scope?.othersKept;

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
            <AlertDialogTitle>{W.eraseTitle(total, capped)}</AlertDialogTitle>
            <AlertDialogDescription>
              {W.eraseBody(total, capped)}
              {scope?.othersNotOffered === true && (
                <span data-slot="ticket-erase-unconfirmed" className="mt-2 block">
                  {W.eraseUnconfirmed}
                </span>
              )}
              {kept !== undefined && kept.count > 0 && (
                <span data-slot="ticket-erase-kept" className="mt-2 block">
                  {W.eraseKept(kept.count, kept.capped)}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {scope != null && (others !== null || needs.open || needs.held) && (
            <AlertDialogBody data-slot="ticket-erase-choices">
              {others !== null && (
                <CheckboxRow
                  data-slot="ticket-erase-address"
                  label={W.eraseAlsoAddress(others.count, others.capped)}
                  description={hold === '' ? undefined : hold}
                  checked={includeAddress}
                  disabled={erasing}
                  onCheckedChange={(checked) => {
                    // A yes given for one set never carries to another: changing what goes asks
                    // each confirmation again, adding the address or taking it away.
                    setIncludeAddress(checked);
                    setAckOpen(false);
                    setAckHeld(false);
                  }}
                />
              )}
              {needs.open && (
                <CheckboxRow
                  data-slot="ticket-erase-confirm-open"
                  label={W.eraseConfirmOpen(needs.many)}
                  checked={ackOpen}
                  disabled={erasing}
                  onCheckedChange={(checked) => setAckOpen(checked)}
                />
              )}
              {needs.held && (
                <CheckboxRow
                  data-slot="ticket-erase-confirm-held"
                  label={W.eraseConfirmHeld(needs.many)}
                  checked={ackHeld}
                  disabled={erasing}
                  onCheckedChange={(checked) => setAckHeld(checked)}
                />
              )}
            </AlertDialogBody>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={erasing} />
            <AlertDialogAction
              destructive
              data-slot="ticket-erase-action"
              waiting={scope == null}
              disabled={!ready}
              armedFor={adding ? 'address' : 'one'}
              loading={erasing}
              onClick={() =>
                onErase({
                  includeAddress: adding,
                  confirmOpen: needs.open && ackOpen,
                  confirmHeldAppeal: needs.held && ackHeld,
                })
              }
            >
              {W.eraseConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
