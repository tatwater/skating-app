import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useMutation, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useState } from 'react';

import { cn } from '@/lib/utils';
import { toastServerRefusal } from '../../../lib/limitToast';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../../kit/alert-dialog';
import { Button } from '../../kit/button';
import { toast } from '../../kit/toast';

/** One row of a report sheet's list: which hazard it is, and the sheet the question opens over. */
export interface InSheet {
  label: string;
  container: HTMLElement | null;
}

type TakeBackOffer = NonNullable<FunctionReturnType<typeof api.hazardWithdrawal.offer>>;
/** Why a hazard stays up though its author would take it back. */
export type StaysUp = Extract<TakeBackOffer, { open: false }>['why'];

/** Said where the button would be. */
export const STAYS_UP_WORDS: Readonly<Record<StaysUp, string>> = {
  confirmed: 'Another skater has said it’s there, so it stays on the map.',
  crossed: 'Another skater marked where they got across it, so it stays on the map.',
  joined: 'It’s one with other marks of the same spot now, so it stays on the map.',
  feature: 'A moderator made it a lasting feature of this lake, so it stays on the map.',
  unknown: 'This lake has too many past marks to check it against, so it stays on the map.',
};

/**
 * The author removes a hazard they posted by mistake, or reads in one line why it stays up. Which of the
 * two is the server's to say (`hazardWithdrawal.offer`: not once another skater has said it's there, or marked a crossing on it), and
 * it's asked again as it's sent: a refusal then is its own words in a toast. What's said afterwards is about
 * the marker, never the ice (D3).
 */
export function TakeBackHazard({
  hazardId,
  inSheet,
  onSending,
  onTakenBack,
}: {
  hazardId: Id<'hazards'>;
  inSheet?: InSheet;
  /** It's on its way to the server, or came back from it still on the map. */
  onSending?: (sending: boolean) => void;
  /** It's off the map: the page about it has nothing left to show. */
  onTakenBack: () => void;
}) {
  const withdraw = useMutation(api.hazardWithdrawal.withdraw);
  const offer = useQuery(api.hazardWithdrawal.offer, { hazardId });
  if (!offer) return null;
  return (
    <TakeBackHazardView
      {...(inSheet !== undefined ? { inSheet } : {})}
      {...(offer.open ? { crossings: offer.crossings } : { staysUp: offer.why })}
      onTakeBack={async () => {
        onSending?.(true);
        try {
          await withdraw({ hazardId });
        } catch (error) {
          onSending?.(false);
          if (toastServerRefusal(error)) return 'answered';
          toast({ title: 'Not removed. Check your connection and try again.', tone: 'bad' });
          return 'unsent';
        }
        toast({ title: 'Your hazard is off the map.' });
        onTakenBack();
        return 'answered';
      }}
    />
  );
}

/** A ridge taken back takes the crossings its author marked on it (D546): said before. Nobody else's ever go. */
export const crossingsGoWords = (count: number) =>
  count === 1
    ? 'The crossing you marked on it comes off the map with it.'
    : 'The crossings you marked on it come off the map with it.';

/**
 * The button and its question, or the line in their place, Convex-free. A question already open when
 * someone confirms the hazard stays open, and its answer is the server's.
 */
export function TakeBackHazardView({
  inSheet,
  crossings = 0,
  staysUp,
  onTakeBack,
}: {
  inSheet?: InSheet;
  /** How many crossings they marked on it: these come off the map when it does. */
  crossings?: number;
  /** What keeps it on the map, when it can't be taken back. */
  staysUp?: StaysUp;
  onTakeBack: () => Promise<'answered' | 'unsent'>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (staysUp !== undefined && !open)
    return (
      <p
        data-slot="hazard-stays-up"
        className={cn(
          'm-0 text-assist leading-body text-fg2 [text-wrap:pretty]',
          inSheet !== undefined && 'max-w-1/2 shrink-0',
        )}
      >
        {STAYS_UP_WORDS[staysUp]}
      </p>
    );
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger
        data-attr="hazard-take-back"
        {...(inSheet !== undefined
          ? { 'aria-label': `Take it back: ${inSheet.label}` }
          : undefined)}
        render={
          <Button
            size={inSheet === undefined ? 'sm' : 'xs'}
            className={inSheet === undefined ? 'self-start' : 'shrink-0'}
          />
        }
      >
        {inSheet === undefined ? 'Take this hazard back' : 'Take it back'}
      </AlertDialogTrigger>
      <AlertDialogContent {...(inSheet?.container ? { container: inSheet.container } : {})}>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove the hazard you posted?</AlertDialogTitle>
          <AlertDialogDescription>
            Use this if you marked it by mistake.
            {crossings === 0 ? null : ` ${crossingsGoWords(crossings)}`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel />
          <AlertDialogAction
            destructive
            loading={busy}
            onClick={async () => {
              setBusy(true);
              const outcome = await onTakeBack();
              setBusy(false);
              if (outcome === 'answered') setOpen(false);
            }}
          >
            Remove hazard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
