import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faPen } from '@fortawesome/sharp-light-svg-icons';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useNavigate } from '@tanstack/react-router';
import { useMutation } from 'convex/react';
import { useState } from 'react';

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
import { DELETE_OWN_POST_WORDS } from './deleteWords';
import { writeError } from './RatingsRow';

/**
 * The author's own: Edit opens the report sheet over this card (`?post=<id>`, D242); Delete is
 * soft and audited (A10-3) — it takes the report off the lake and the feed, so it asks first, and
 * it's red only once armed.
 */
export function OwnActions({ reportId }: { reportId: string }) {
  const navigate = useNavigate();
  const remove = useMutation(api.reports.remove);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Button
        size="sm"
        data-attr="report-edit"
        onClick={() =>
          void navigate({
            to: '/report/$id',
            params: { id: reportId },
            search: (prev) => ({ ...prev, post: reportId }),
          })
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
          {error !== null && (
            <AlertDialogBody>
              <AlertDialogError title="Not deleted.">{error}</AlertDialogError>
            </AlertDialogBody>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel />
            <AlertDialogAction
              destructive
              loading={busy}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await remove({ reportId: reportId as Id<'reports'> });
                  setOpen(false);
                } catch (err) {
                  setError(writeError(err, 'Check your connection and try again.'));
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
