import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faShieldHalved } from '@fortawesome/sharp-light-svg-icons';
import { api } from '@skating/convex/api';
import { useQuery } from 'convex/react';
import { type ReactNode, useState } from 'react';
import { useRole } from '@/lib/useRole';
import { useSaidMutation } from './admin/said';
import { UndoProvider, useUndo, useUndoServer } from './admin/shell/undo';
import { answerOf, useSpareRead } from './skater/panels/useSpareRead';
import { Button } from './ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from './ui/dialog';
import { Label } from './ui/label';
import { Textarea } from './ui/textarea';

/** Whether the current user is at least a moderator (D37) — gates the inline actions below. */
export function useIsModerator(): boolean {
  const profile = useQuery(api.profiles.current, {});
  return profile?.role === 'moderator' || profile?.role === 'admin';
}

type Target = 'report' | 'post' | 'comment' | 'hazard';

const NOUN: Record<Target, string> = {
  report: 'Report',
  post: 'Post',
  comment: 'Comment',
  hazard: 'Hazard',
};

/** What a takedown takes, and what stays: read before the press. `reports` is a post's count. */
function takes(target: Target, reports: number | null | undefined): string {
  switch (target) {
    case 'report':
      return 'Either one takes this report out of the app for every skater. Its link will say it isn’t available. Any hazards it marked stay on the map.';
    case 'post': {
      if (reports === 0)
        return 'Either one takes the whole post out of the app for every skater. None of its reports are up now.';
      const members =
        reports == null
          ? 'every report in it'
          : reports === 1
            ? 'the 1 report in it'
            : `all ${reports} reports in it`;
      return `Either one takes the whole post out of the app for every skater, with ${members}. Their links will say they aren’t available. Any hazards they marked stay on the map.`;
    }
    case 'comment':
      return 'Either one takes this comment out of the thread for every skater. Replies to it stay.';
    case 'hazard':
      return 'Either one takes this warning off the map for every skater. Its link will say it isn’t available. Any report it came from stays up.';
  }
}

/** What happens to the flags on it: the same as Hide in the console's inbox. */
const FLAGS =
  'Any flags open on it are closed, and whoever sent them is told. One you sent yourself stays open for another moderator.';

/** Its author is told of a report or a comment, and of a post by the reports it takes. Not of a hazard. */
const told = (target: Target, reports: number | null | undefined): string =>
  target === 'hazard' || (target === 'post' && reports === 0)
    ? ''
    : 'Its author is told too, but not who did it or why.';

const UNDOABLE =
  'You can undo either one. Within a minute, nobody hears about it. Later, use Restore on its author’s page in the console. It counts on their record as hidden or as removed, whichever you press.';

/** What the receipt says under "Post hidden". */
const receiptLine = (
  target: Target,
  reports: number | null | undefined,
  flagsClosed: number,
  /** Too many to close with it: they're closing now, and nobody has counted them. */
  flagsClosing: boolean,
): string => {
  const gone =
    target !== 'post' || !reports
      ? 'Skaters no longer see it'
      : reports === 1
        ? 'Its 1 report went with it'
        : `Its ${reports} reports went with it`;
  // Counted, never "the flag": one the moderator sent themselves may still be open.
  if (flagsClosing) return `${gone}, and the flags on it are closing now`;
  if (flagsClosed === 0) return gone;
  return flagsClosed === 1
    ? `${gone}, and 1 flag on it is closed`
    : `${gone}, and ${flagsClosed} flags on it are closed`;
};

/**
 * Role-gated inline moderator takedown (D32/D37) — hide or remove a **visible** report/comment, each
 * requiring a reason (written to the `moderationActions` audit log). The box says first what goes and
 * what stays; once it has landed, the console's own receipt says so with its Undo (D226, D685). It brings
 * that Undo itself, so only a moderator loads it. What was hidden takes this control with it, and the
 * receipt's Undo still runs: undoing a takedown asks no reason, so it needs no dialog. Renders nothing
 * for non-moderators, so callers can drop it in unconditionally.
 */
export function ModeratorActions(props: {
  targetType: Target;
  targetId: string;
  /** The trigger's text — set when two of these sit side by side (a Report and its Post). */
  label?: string;
}) {
  const { canModerate } = useRole();
  // `canModerate`, not `isModerator`: a departing operator's takedown mutations are refused by
  // `requireContributorRole`, so showing the control would offer a button that throws.
  return canModerate ? (
    <WithUndo>
      <Takedown {...props} />
    </WithUndo>
  ) : null;
}

function WithUndo({ children }: { children: ReactNode }) {
  return <UndoProvider server={useUndoServer()}>{children}</UndoProvider>;
}

function Takedown({
  targetType,
  targetId,
  label = 'Moderate',
}: {
  targetType: Target;
  targetId: string;
  label?: string;
}) {
  const { announce } = useUndo();
  // A refusal is the net's toast (D268), wherever the moderator is — a viewer who lost the
  // permission meanwhile, with this control gone, included.
  const setStatus = useSaidMutation(api.moderation.setModerationStatus);
  const [reason, setReason] = useState('');
  // The form's own check, never a server's words.
  const [missing, setMissing] = useState(false);
  // While a takedown is out the dialog holds open; refused, it stays open over the reason.
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // The box holds without it, saying "every report in it".
  const reports = answerOf(
    useSpareRead(
      api.moderation.reportsUpInPost,
      open && targetType === 'post' ? { postId: targetId } : 'skip',
    ),
  );

  const act = async (status: 'hidden' | 'removed') => {
    if (!reason.trim()) {
      setMissing(true);
      return;
    }
    setMissing(false);
    setBusy(true);
    try {
      const done = await setStatus({ targetType, targetId, status, reason: reason.trim() });
      void announce({
        title: `${NOUN[targetType]} ${status}`,
        // What it did, not what the box had counted: that may still have been loading.
        description: receiptLine(
          targetType,
          done.reportsMoved ?? reports,
          done.flagsClosed ?? 0,
          done.flagsClosing === true,
        ),
        target: { targetType, targetId },
        actionId: done.actionId,
        ...(done.undoable ? { undoNeedsReason: done.undoNeedsReason } : { undoable: false }),
      });
      // Landed: the dialog closes, its reason with it — never left armed for a second takedown.
      setOpen(false);
      setReason('');
    } catch {
      // Refused: said in its toast.
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && busy) return;
        setOpen(next);
      }}
    >
      <DialogTrigger render={<Button variant="ghost" size="sm" />}>
        <FontAwesomeIcon icon={faShieldHalved} className="size-4" />
        {label}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Hide or remove this {targetType}?</DialogTitle>
          <DialogDescription>
            <span className="block">{takes(targetType, reports)}</span>
            <span className="mt-2 block">
              {[FLAGS, told(targetType, reports)].filter(Boolean).join(' ')}
            </span>
            <span className="mt-2 block">{UNDOABLE}</span>
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mod-reason">Reason</Label>
          <Textarea
            id="mod-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why is this being taken down?"
          />
        </div>
        {missing ? <p className="text-destructive text-sm">A reason is required.</p> : null}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" disabled={busy} />}>Cancel</DialogClose>
          <Button
            variant="secondary"
            onClick={() => act('hidden')}
            disabled={!reason.trim() || busy}
          >
            Hide
          </Button>
          <Button
            variant="destructive"
            onClick={() => act('removed')}
            disabled={!reason.trim() || busy}
          >
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
