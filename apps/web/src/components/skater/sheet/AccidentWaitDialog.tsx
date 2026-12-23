import { ACCIDENT_WAIT, type SheetReport } from '@skating/core';
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/kit/alert-dialog';
import { Button } from '@/components/kit/button';
import { INK_PRIMARY } from '@/components/skater/styles';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { SpotActions, WaitNote } from './AccidentPanel';
import type { AccidentSpotActions } from './useAccidentSpot';

/**
 * *You might want to wait a little*, once more as they press *Post* (D503). It asks and never holds:
 * *Post it now* is always there, since someone may have to be warned today, and the spot can go on
 * the map by itself while the story waits. *Save it for later* keeps the draft and closes the sheet.
 */
export function AccidentWaitDialog({
  open,
  report,
  editing,
  canPin,
  spot,
  container,
  onSave,
  onPost,
  onKeep,
}: {
  open: boolean;
  report: SheetReport;
  /** The report is already up: there's no draft to keep, so the way back is to keep writing. */
  editing: boolean;
  canPin: boolean;
  spot: Pick<AccidentSpotActions, 'pick' | 'pinNow' | 'pinning' | 'checking'>;
  container?: HTMLElement | null;
  onSave: () => void;
  onPost: () => void;
  onKeep: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onKeep()}>
      <AlertDialogContent
        data-slot="accident-wait-dialog"
        className="ph-no-capture md:w-[36rem]"
        {...(container ? { container } : {})}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{ACCIDENT_WAIT.title}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogBody className="flex flex-col gap-(--space-4)">
          <WaitNote heading={false} canPin={canPin} />
          {canPin ? (
            <div className="flex flex-col gap-(--space-2)">
              <SpotActions report={report} spot={spot} offerNow />
            </div>
          ) : null}
        </AlertDialogBody>
        {/* Three buttons wrap where they don't fit; on a phone they stack, the first choice on top. */}
        <AlertDialogFooter className="[&>span]:flex-wrap [&>span]:justify-end max-md:[&>span]:w-full max-md:[&>span]:flex-col-reverse max-md:[&>span]:items-stretch">
          <Button
            variant={editing ? 'primary' : 'outline'}
            data-attr="accident-wait-keep"
            className={editing ? INK_PRIMARY : undefined}
            onClick={onKeep}
          >
            {ACCIDENT_WEB_WORDS.keepWriting}
          </Button>
          <Button data-attr="accident-wait-post" onClick={onPost}>
            {ACCIDENT_WAIT.post}
          </Button>
          {editing ? null : (
            <Button
              variant="primary"
              data-attr="accident-wait-save"
              className={INK_PRIMARY}
              onClick={onSave}
            >
              {ACCIDENT_WAIT.save}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
