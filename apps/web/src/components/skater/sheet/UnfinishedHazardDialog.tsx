import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/kit/alert-dialog';
import { Button } from '@/components/kit/button';
import { INK_PRIMARY } from '../styles';
import { portalInto } from './LeaveQuestion';
import type { UnfinishedHazard } from './unfinishedHazard';

/**
 * *Post*, with a hazard on one of its lakes begun and never posted. It asks and never holds: the
 * report can always go without it, and the hazard keeps for later.
 */
export function UnfinishedHazardDialog({
  hazard,
  lake,
  container,
  onFinish,
  onPost,
  onKeep,
}: {
  /** `null`: nothing to ask. */
  hazard: UnfinishedHazard | null;
  lake: string | undefined;
  container?: HTMLElement | null;
  onFinish: () => void;
  onPost: () => void;
  /** Neither: back to the report. */
  onKeep: () => void;
}) {
  if (hazard === null) return null;
  return (
    <AlertDialog open onOpenChange={(next) => !next && onKeep()}>
      <AlertDialogContent data-slot="unfinished-hazard-dialog" {...portalInto(container)}>
        <AlertDialogHeader>
          <AlertDialogTitle>Your hazard isn’t posted yet</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogBody>
          <p className="m-0 text-row text-fg1">
            <strong className="font-semibold">{hazard.label}</strong>
            {lake === undefined ? '' : ` on ${lake}`}: you started it, but it won’t go up with this
            report. Until you post it, nobody else can see it.
          </p>
        </AlertDialogBody>
        <AlertDialogFooter>
          <Button data-attr="unfinished-hazard-post" onClick={onPost}>
            Post without it
          </Button>
          <AlertDialogAction
            data-attr="unfinished-hazard-finish"
            className={INK_PRIMARY}
            onClick={onFinish}
          >
            Finish the hazard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
