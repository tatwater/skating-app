import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faPen } from '@fortawesome/sharp-light-svg-icons';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useNavigate } from '@tanstack/react-router';
import { useMutation } from 'convex/react';
import { useState } from 'react';

import { toastServerRefusal } from '../../../lib/limitToast';
import { editOfReport, useSending } from '../../../lib/sends';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogError,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '../../kit/alert-dialog';
import { Button } from '../../kit/button';
import { toast } from '../../kit/toast';
import { StillWaiting } from '../StillWaiting';
import { overPageState } from '../sheet/sheetHostModel';
import { DELETE_OWN_POST_WORDS, type LeftUp, staysUpWords } from './deleteWords';

/**
 * The author's own: Edit opens the report sheet over this card, on whatever page it's on (`?post=<id>`,
 * D242), and closes to it as it was (`overPageState`); Delete is
 * soft and audited (A10-3) — it takes the report off the lake and the feed, so it asks first, and
 * it's red only once armed. What the report put up elsewhere doesn't go with it, and the question says so.
 */
export function OwnActions({
  reportId,
  leaves,
  onDeleting,
  onDeleted,
}: {
  reportId: string;
  leaves: LeftUp | null;
  /** It's on its way to the server, or came back from it still up. */
  onDeleting?: (deleting: boolean) => void;
  /** It's gone: the page about it has nothing left to show. */
  onDeleted?: () => void;
}) {
  const navigate = useNavigate();
  // Opened again it would start from what's posted, and saving that would undo the edit on its way.
  const saving = useSending(editOfReport(reportId));
  const remove = useMutation(api.reports.remove);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Until it's known what stays up, there's no deleting without having been told.
  const stays = leaves === null ? [] : staysUpWords(leaves);
  return (
    <>
      <StillWaiting
        waiting={saving}
        about="Your changes haven’t been saved yet."
        className="-order-1 basis-full"
      />
      <Button
        size="sm"
        data-attr="report-edit"
        disabled={saving}
        onClick={() =>
          void navigate({
            to: '.',
            search: (prev: Record<string, unknown>) => ({ ...prev, post: reportId }),
            state: overPageState,
            resetScroll: false,
          } as never)
        }
      >
        <FontAwesomeIcon icon={faPen} aria-hidden="true" className="h-[0.8125rem]" />
        Edit report
      </Button>
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setError(null);
        }}
      >
        <AlertDialogTrigger
          data-attr="report-delete"
          render={<Button size="sm" className="ml-auto text-bad inset-ring-bad" />}
        >
          Delete
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this report?</AlertDialogTitle>
            <AlertDialogDescription>{DELETE_OWN_POST_WORDS}</AlertDialogDescription>
          </AlertDialogHeader>
          {(stays.length > 0 || error !== null) && (
            <AlertDialogBody>
              {stays.map((line) => (
                <p key={line} className="m-0 text-row text-fg1 [text-wrap:pretty]">
                  {line}
                </p>
              ))}
              {error !== null && <AlertDialogError title="Not deleted.">{error}</AlertDialogError>}
            </AlertDialogBody>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel />
            <AlertDialogAction
              destructive
              loading={busy}
              waiting={leaves === null}
              onClick={async () => {
                setBusy(true);
                setError(null);
                onDeleting?.(true);
                try {
                  await remove({ reportId: reportId as Id<'reports'> });
                  setOpen(false);
                  toast({ title: 'Your report is deleted.' });
                  onDeleted?.();
                } catch (err) {
                  onDeleting?.(false);
                  // A refusal is a toast, and the dialog stays to try again (D268).
                  if (!toastServerRefusal(err)) setError('Check your connection and try again.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              Delete report
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
