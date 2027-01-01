import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faXmark } from '@fortawesome/sharp-light-svg-icons';
import { Button } from '@/components/kit/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { cn } from '@/lib/utils';
import { AGE_TONE, agoWords, ONE_VIEW, pictureAlt, timeWords } from './camWords';
import type { CamShowing } from './useLakeCams';

/** A picture as large as the window takes it, whole, its age still beside it. */
export function CamFullScreen({
  name,
  picture,
  credit,
  now,
  onClose,
}: {
  name: string;
  picture: CamShowing<'picture'>;
  credit: string | null;
  now: number;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        size="viewer"
        data-slot="cam-full-screen"
        className="inset-0 border-0 bg-bg pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex min-h-14 shrink-0 items-center gap-(--space-3) px-(--space-6) py-(--space-2) max-md:px-(--space-5)">
          <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-(--space-3_5) gap-y-(--space-1)">
            <DialogTitle className="text-[1.0625rem] leading-tight tracking-normal normal-case">
              {name}
            </DialogTitle>
            <span
              className={cn(
                'font-(family-name:--family-mono) text-mono-sm text-fg2',
                AGE_TONE[picture.age],
              )}
            >
              {picture.age !== 'fresh' && 'Last picture, '}
              {timeWords(picture.changedAt, now)} · {agoWords(picture.changedAt, now)}
            </span>
          </div>
          <DialogClose
            render={
              <Button
                variant="bare"
                size="icon"
                aria-label="Close full screen"
                className="-me-(--space-2_5) shrink-0"
              />
            }
          >
            <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
          </DialogClose>
        </div>
        <div className="min-h-0 flex-1 px-(--space-4) max-md:px-0">
          <img
            src={picture.url}
            alt={pictureAlt(name, picture, now)}
            className="block size-full object-contain"
          />
        </div>
        <p className="m-0 shrink-0 px-(--space-6) py-(--space-4) text-assist leading-normal text-fg2 max-md:px-(--space-5)">
          {ONE_VIEW}
          {credit !== null && ` ${credit}`}
        </p>
      </DialogContent>
    </Dialog>
  );
}
