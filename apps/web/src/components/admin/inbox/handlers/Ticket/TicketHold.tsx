import { LEGAL_HOLD_SETTINGS, MAX_LEGAL_HOLD_NOTE_LENGTH } from '@skating/core';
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
import { Field, FieldDescription, FieldLabel } from '@/components/kit/input';
import { Textarea } from '@/components/kit/textarea';
import { shownName } from '../../blocks/shownName';
import { dayTime } from '../Flag/flagFormat';
import type { TicketItem } from './ticketModel';
import { TICKET_WORDS as W } from './ticketWords';

/** A conversation's legal hold, as the item carries it (`ticket.legalHold`). */
export type TicketHoldState = NonNullable<TicketItem['ticket']['legalHold']>;

/**
 * What the view needs to draw a legal hold — the container binds it (`TicketHandler`): the levers
 * the server allows (`can.hold`, `can.liftHold`, an admin's), and the two writes, each resolving
 * whether it landed (a toast says either way), and whether one is out.
 */
export type TicketHoldProps = {
  hold: TicketHoldState | null;
  canPlace: boolean;
  canLift: boolean;
  onPlace: (note: string) => Promise<boolean>;
  onLift: (confirmErase: boolean) => Promise<boolean>;
  busy: boolean;
  timeZone?: string | undefined;
};

/**
 * **A legal hold, at the side's foot** where the Erase lever sits (an Erase is refused while it
 * stands): the panel any staffer reads — *Kept for a legal reason*, who kept it and when, the note
 * saying why, and, once the account it came from is gone, that we keep it only because of the hold —
 * then an admin's lever, *Keep for a legal reason* or *Lift the hold*, each behind its confirm.
 *
 * *Keep* asks for the note (the server refuses one empty or too long, in a toast). *Lift* says what
 * happens next; past the account it says the lift erases the conversation for good, its action is
 * destructive (armed on the first press), and its yes is the one the server asks for. Nothing here
 * says a hold keeps anything we hadn't already kept.
 */
export function TicketHold({
  hold,
  canPlace,
  canLift,
  onPlace,
  onLift,
  busy,
  timeZone,
}: TicketHoldProps) {
  const [placeOpen, setPlaceOpen] = useState(false);
  const [liftOpen, setLiftOpen] = useState(false);
  const [note, setNote] = useState('');
  // Each opening starts empty: a closed dialog forgets its note.
  useEffect(() => {
    if (!placeOpen) setNote('');
  }, [placeOpen]);
  if (hold === null && !canPlace) return null;
  const gone = hold?.state === 'accountGone';
  const by = hold === null ? null : shownName(hold.placedBy);
  return (
    <div data-slot="ticket-hold" className="flex min-w-0 flex-col items-start gap-(--space-2_5)">
      {hold !== null && (
        <section
          data-slot="ticket-hold-panel"
          data-state={hold.state}
          aria-label={W.holdTitle}
          className="flex w-full min-w-0 flex-col gap-(--space-1_5) rounded-(--radius-md) border border-solid border-line px-(--space-3) py-(--space-2_5)"
        >
          <span className="text-body font-medium text-fg1">{W.holdTitle}</span>
          {hold.placedAt !== null && (
            <span data-slot="ticket-hold-by" className="text-assist leading-list text-fg3">
              {W.holdBy(by, dayTime(hold.placedAt, timeZone))}
            </span>
          )}
          {gone && (
            <span data-slot="ticket-hold-gone" className="text-assist leading-list text-fg2">
              {W.holdAccountGone}
            </span>
          )}
          {hold.note !== null && (
            <>
              <span className="mt-(--space-1) text-assist font-medium text-fg2">{W.holdWhy}</span>
              <p
                data-slot="ticket-hold-note"
                className="m-0 whitespace-pre-wrap break-words text-assist text-fg1"
              >
                {hold.note}
              </p>
            </>
          )}
        </section>
      )}
      {canPlace && (
        <Button
          data-slot="ticket-hold-place"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => setPlaceOpen(true)}
        >
          {W.hold}
        </Button>
      )}
      {canLift && (
        <Button
          data-slot="ticket-hold-lift"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => setLiftOpen(true)}
        >
          {W.liftHold}
        </Button>
      )}
      <AlertDialog
        open={placeOpen}
        onOpenChange={(next) => {
          if (!next && !busy) setPlaceOpen(false);
        }}
      >
        <AlertDialogContent data-slot="ticket-hold-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>{W.holdDialogTitle}</AlertDialogTitle>
            <AlertDialogDescription>{W.holdDialogBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogBody>
            <Field>
              <FieldLabel>{W.holdNote}</FieldLabel>
              <Textarea
                data-slot="ticket-hold-note-input"
                rows={4}
                maxLength={MAX_LEGAL_HOLD_NOTE_LENGTH}
                value={note}
                disabled={busy}
                onChange={(e) => setNote(e.target.value)}
              />
              <FieldDescription>
                {W.holdNoteHelp(LEGAL_HOLD_SETTINGS.keepAfterLiftWords)}
              </FieldDescription>
            </Field>
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy} />
            <AlertDialogAction
              data-slot="ticket-hold-action"
              disabled={note.trim() === ''}
              loading={busy}
              onClick={() =>
                void onPlace(note).then((landed) => {
                  if (landed) setPlaceOpen(false);
                })
              }
            >
              {W.holdConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        open={liftOpen}
        onOpenChange={(next) => {
          if (!next && !busy) setLiftOpen(false);
        }}
      >
        <AlertDialogContent data-slot="ticket-lift-confirm" data-state={gone ? 'erases' : 'lifts'}>
          <AlertDialogHeader>
            <AlertDialogTitle>{gone ? W.liftEraseTitle : W.liftTitle}</AlertDialogTitle>
            <AlertDialogDescription>{gone ? W.liftEraseBody : W.liftBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy} />
            <AlertDialogAction
              data-slot="ticket-lift-action"
              destructive={gone}
              armedFor={gone ? 'erase' : 'lift'}
              loading={busy}
              onClick={() =>
                // The refused lift closes too: the toast says why, and nothing changed.
                void onLift(gone).then(() => setLiftOpen(false))
              }
            >
              {gone ? W.liftEraseConfirm : W.liftConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
