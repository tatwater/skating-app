import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronLeft, faChevronRight, faXmark } from '@fortawesome/sharp-light-svg-icons';
import { type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/kit/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@/components/kit/dialog';
import { cn } from '@/lib/utils';
import { CamShows, LiveDot, type OpenCam, Says } from './CamParts';
import { CAM_ROW, CamRow } from './CamRow';
import { type CamPlace, COUNT, HeadButton } from './CamViewer';
import { AGE_TONE, agoWords, ONE_VIEW, offWord, timeWords } from './camWords';

/**
 * A camera as large as the window takes it, whatever it shows, with the way to the lake's others: a bar
 * over it and its words under it. The list opens **beside** the camera, or under it on an upright screen:
 * nothing of ours may lie over YouTube's player.
 */
export function CamFullScreen({
  where,
  credit,
  place,
  opener,
  onClose,
  ...open
}: OpenCam & {
  /** Where it is and whose, and the credit its terms ask for where that doesn't say it. */
  where: string | null;
  credit: string | null;
  place?: CamPlace;
  /** The button that opened it, or the one in its place since: where the focus goes back. */
  opener: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  const { cam, outline, now, start } = open;
  const { as } = cam.shows;
  const [choosing, setChoosing] = useState(false);
  const count = useRef<HTMLButtonElement>(null);
  const current = useRef<HTMLButtonElement>(null);
  const list = useId();
  // biome-ignore lint/correctness/useExhaustiveDependencies: on to the next camera's row, when the arrows step.
  useEffect(() => {
    if (choosing) current.current?.focus();
  }, [choosing, cam._id]);
  const chosen = () => {
    count.current?.focus();
    setChoosing(false);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    // Held down, it would go through every camera on the lake, and count each as opened.
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'ArrowLeft') place?.onStep(-1);
    else if (event.key === 'ArrowRight') place?.onStep(1);
  };

  return (
    <Dialog
      open
      onOpenChange={(stays, { reason }) => {
        if (stays) return;
        if (choosing && place && reason === 'escape-key') chosen();
        else onClose();
      }}
    >
      <DialogContent
        size="viewer"
        data-slot="cam-full-screen"
        finalFocus={opener}
        onKeyDown={onKeyDown}
        className="ph-no-capture inset-0 overflow-x-hidden overflow-y-auto border-0 bg-bg pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex shrink-0 flex-wrap items-center gap-x-(--space-3) px-(--space-6) py-(--space-2) max-md:px-(--space-5)">
          {/* On a narrow screen it has a line of its own, under the controls. */}
          <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-(--space-3_5) gap-y-(--space-1) max-[35rem]:order-last max-[35rem]:basis-full max-[35rem]:pb-(--space-2)">
            <DialogTitle className="text-[1.0625rem] leading-tight tracking-normal normal-case [overflow-wrap:anywhere]">
              {cam.name}
            </DialogTitle>
            <Standing {...open} />
          </div>
          {place && (
            <div className="flex shrink-0 items-center gap-(--space-0_5) max-[35rem]:-ms-(--space-2_5) max-[35rem]:me-auto">
              <HeadButton
                label="Previous camera"
                icon={faChevronLeft}
                attr="cams-previous"
                onClick={() => place.onStep(-1)}
              />
              <Button
                ref={count}
                variant="bare"
                size="sm"
                data-attr="cams-choose"
                aria-label={`${place.index + 1} of ${place.cams.length}. Choose a camera`}
                aria-expanded={choosing}
                aria-controls={choosing ? list : undefined}
                onClick={() => setChoosing(!choosing)}
                className={cn(COUNT, 'max-md:min-h-btn')}
              >
                {place.index + 1} of {place.cams.length}
              </Button>
              <HeadButton
                label="Next camera"
                icon={faChevronRight}
                attr="cams-next"
                onClick={() => place.onStep(1)}
              />
              <span role="status" className="sr-only">
                {cam.name}
              </span>
            </div>
          )}
          <DialogClose
            render={
              <Button
                variant="bare"
                size="icon"
                aria-label="Close full screen"
                className="-me-(--space-2_5) shrink-0 max-[35rem]:ms-auto"
              />
            }
          >
            <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
          </DialogClose>
        </div>

        <div
          className={cn(
            'flex min-h-[12.5rem] flex-1 px-(--space-4) max-md:px-0 portrait:flex-col',
            // Room for a player at its least and a few rows; shorter than that, it all scrolls.
            choosing && 'portrait:min-h-[22.5rem]',
          )}
        >
          <div
            ref={start.stage}
            data-slot="cam-stage"
            className="relative min-h-[12.5rem] min-w-[12.5rem] flex-1 overflow-hidden"
          >
            <CamShows {...open} />
          </div>
          {choosing && place && (
            <ul
              id={list}
              aria-label="Lake cams"
              className="m-0 max-h-1/2 min-h-0 min-w-0 shrink list-none overflow-y-auto border-0 border-solid border-line p-0 portrait:border-t landscape:max-h-none landscape:w-[min(24rem,50%)] landscape:border-s"
            >
              {place.cams.map((other) => {
                const here = other._id === cam._id;
                return (
                  <li key={other._id}>
                    <button
                      ref={here ? current : undefined}
                      type="button"
                      data-attr="cams-open"
                      aria-current={here || undefined}
                      onClick={() => {
                        chosen();
                        if (!here) place.onPick(other);
                      }}
                      className={cn(
                        CAM_ROW,
                        'w-full cursor-pointer border-0 bg-transparent text-start font-[inherit]',
                        here && 'bg-raise',
                      )}
                    >
                      <CamRow cam={other} outline={outline} now={now} playing={here && open.live} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex shrink-0 flex-col gap-(--space-1) px-(--space-6) py-(--space-4) max-md:px-(--space-5)">
          <Says {...open} />
          {where !== null && <p className="m-0 text-assist leading-normal text-fg2">{where}</p>}
          {as !== 'off' && (
            <p className="m-0 text-assist leading-normal text-fg2">
              {ONE_VIEW}
              {credit !== null && as !== 'link' && ` ${credit}`}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** How old or how live it is, beside its name. Nothing beside a player: what's on in it may be hours old (`Says`). */
function Standing({ cam: { shows }, picture, now, live }: OpenCam) {
  const type = 'font-(family-name:--family-mono) text-mono-sm text-fg2';
  if (picture !== null) {
    return (
      <span className={cn(type, AGE_TONE[picture.age])}>
        {picture.age !== 'fresh' && 'Last picture, '}
        {timeWords(picture.changedAt, now)} · {agoWords(picture.changedAt, now)}
      </span>
    );
  }
  if (shows.as === 'video') {
    return live ? null : (
      <span className={type}>
        <LiveDot />
        Live
      </span>
    );
  }
  return shows.as === 'off' ? <span className={type}>{offWord(shows)}</span> : null;
}
