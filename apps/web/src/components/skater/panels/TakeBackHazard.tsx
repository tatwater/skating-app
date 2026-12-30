import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useMutation } from 'convex/react';
import { useState } from 'react';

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
interface InSheet {
  label: string;
  container: HTMLElement | null;
}

/**
 * The author removes a hazard they posted by mistake. Who may, and until when, is the server's to say
 * (`hazardWithdrawal.withdraw`: not once another skater has said it's there), so a refusal is its own
 * words in a toast. What's said afterwards is about the marker, never the ice (D3).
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
  return (
    <TakeBackHazardView
      {...(inSheet !== undefined ? { inSheet } : {})}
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

/**
 * The button and its question, Convex-free. The question is the second thought: *Remove hazard* takes one
 * press. It stays up only while it could still be sent.
 */
export function TakeBackHazardView({
  inSheet,
  onTakeBack,
}: {
  inSheet?: InSheet;
  onTakeBack: () => Promise<'answered' | 'unsent'>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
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
          <AlertDialogDescription>Use this if you marked it by mistake.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel />
          <AlertDialogAction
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
