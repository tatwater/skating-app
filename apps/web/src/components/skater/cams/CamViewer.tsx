import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faChevronLeft,
  faChevronRight,
  faClock,
  faExpand,
  faFlag,
  faXmark,
} from '@fortawesome/sharp-light-svg-icons';
import { type ReactNode, type Ref, useRef, useState } from 'react';
import { Button } from '@/components/kit/button';
import { cn } from '@/lib/utils';
import { CamDrawing, type LakeOutline } from './CamDrawing';
import { CamFullScreen } from './CamFullScreen';
import { CamShows, Says, SiteLink } from './CamParts';
import {
  AGE_TONE,
  agoWords,
  creditWords,
  ONE_VIEW,
  offWord,
  pictureWhen,
  whereWords,
} from './camWords';
import { SuggestCamButton } from './suggest/SuggestCamButton';
import type { LakeCamView } from './useLakeCams';
import { useLiveStart } from './useLiveStart';

/**
 * A lake's cameras, one open (boards 1.2–1.6, 2.2–2.6): what it shows, how old that is, whose it is,
 * and the way to say something's wrong with it. The picture's own time sits under it, never on it.
 */

/** *Something's wrong?*, and the owner's own ask, which it leads to. */
export type CamAskKind = 'wrong' | 'mine';
/** What may be open over the cameras: a question about one, or the way to send in another. */
export type CamsAsk = CamAskKind | 'suggest';

/** The `data-panel-trigger` of the button that asked: where the forms put the focus back. */
export const camAskKey = (cameraId: string) => `cam:${cameraId}`;

/** The row over whatever the cameras' plate shows. On a phone its × is the sheet's, beside it. */
export function CamsHead({
  phone,
  onClose,
  children,
}: {
  phone: boolean;
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <div
      data-slot="cams-head"
      // The sheet keeps its grab strip above this row, and its × beside it.
      data-sheet-back={phone ? '' : undefined}
      className="flex min-h-11.5 shrink-0 items-center gap-(--space-0_5) ps-(--space-4) pe-(--space-2) max-md:ps-(--space-5) max-md:pe-12 max-md:pb-(--space-2_5)"
    >
      <h2 className="m-0 me-auto text-kick leading-none font-semibold tracking-kick whitespace-nowrap text-fg uppercase">
        Lake cams
      </h2>
      {children}
      {!phone && (
        <HeadButton label="Close lake cams" icon={faXmark} attr="cams-close" onClick={onClose} />
      )}
    </div>
  );
}

export function HeadButton({
  label,
  icon,
  attr,
  onClick,
  ref,
}: {
  label: string;
  icon: typeof faXmark;
  attr: string;
  onClick: () => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <Button
      ref={ref}
      variant="bare"
      size="icon-sm"
      aria-label={label}
      data-attr={attr}
      onClick={onClick}
      className="max-md:size-btn"
    >
      <FontAwesomeIcon icon={icon} aria-hidden="true" />
    </Button>
  );
}

/** "2 of 8", between the arrows. */
export const COUNT =
  'mx-0 px-(--space-1_5) font-(family-name:--family-mono) text-mono-sm font-medium tracking-normal normal-case';

/** What's under the head. In the plate it scrolls by itself; on a phone the sheet does. */
export function CamsBody({ children }: { children: ReactNode }) {
  return (
    <div data-slot="cams-body" className="flex flex-col md:min-h-0 md:overflow-y-auto">
      {children}
    </div>
  );
}

/** The lake's cameras, when it has several, and this one's place among them. */
export interface CamPlace {
  cams: readonly LakeCamView[];
  index: number;
  onStep: (by: -1 | 1) => void;
  onPick: (cam: LakeCamView) => void;
  /** The list, in the card's place. */
  onList: () => void;
}

export interface CamViewerProps {
  cam: LakeCamView;
  outline: LakeOutline | null;
  now: number;
  phone?: boolean;
  place?: CamPlace;
  onAsk: (kind: CamAskKind) => void;
  /** Full screen: held by the page, since a phone turned on its side draws all of this afresh. */
  large?: boolean;
  onLarge: (large: boolean) => void;
  /** Opens the form for a camera we don't have. Absent for somebody who can't send one. */
  onSuggest?: (() => void) | undefined;
  onClose: () => void;
}

export function CamViewer({
  cam,
  outline,
  now,
  phone = false,
  place,
  onAsk,
  large = false,
  onLarge,
  onSuggest,
  onClose,
}: CamViewerProps) {
  const { shows } = cam;
  // By its address, so a new picture is tried afresh.
  const [broken, setBroken] = useState<string | null>(null);
  const fullScreen = useRef<HTMLButtonElement>(null);
  const start = useLiveStart(
    shows.as === 'video' ? `${cam._id} ${shows.videoId}` : null,
    large ? 'full screen' : 'card',
  );
  const live = shows.as === 'video' && (start.playing || start.startsItself);
  const picture = shows.as === 'picture' && broken !== shows.url ? shows : null;
  const credit = creditWords(cam);
  const where = whereWords(cam, !live);
  const isOff = shows.as === 'off' && offWord(shows) === 'Off';
  const site = isOff || shows.as === 'link' ? null : cam.pageUrl;
  const open = { cam, outline, now, picture, onBroken: setBroken, start, live };

  return (
    <>
      <CamsHead phone={phone} onClose={onClose}>
        {place && (
          <>
            <HeadButton
              label="Previous camera"
              icon={faChevronLeft}
              attr="cams-previous"
              onClick={() => place.onStep(-1)}
            />
            <Button
              variant="bare"
              size="sm"
              data-attr="cams-all"
              aria-label={`${place.index + 1} of ${place.cams.length}. See them all`}
              onClick={place.onList}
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
          </>
        )}
        <HeadButton
          ref={fullScreen}
          label="Full screen"
          icon={faExpand}
          attr="cams-full-screen"
          onClick={() => onLarge(true)}
        />
      </CamsHead>

      <CamsBody>
        <div
          // Under the full screen it holds our drawing, so there's only ever the one player.
          ref={large ? undefined : start.stage}
          data-slot="cam-stage"
          // A picture's shape, and never under the least a player may be. On a phone on its side, no more
          // than that either: full width at that shape is taller than the screen.
          className="relative aspect-video min-h-[12.5rem] max-md:landscape:aspect-auto max-md:landscape:h-[12.5rem] w-full shrink-0 overflow-hidden bg-raise"
        >
          {large ? <CamDrawing cam={cam} outline={outline} /> : <CamShows {...open} />}
        </div>
        {picture !== null && (
          <p
            data-slot="cam-age"
            data-age={picture.age}
            className={cn(
              'm-0 flex min-h-8.5 shrink-0 items-baseline gap-x-(--space-2) bg-raise px-(--space-4) py-(--space-1_5) font-(family-name:--family-mono) text-mono-sm leading-snug font-medium text-fg max-md:px-(--space-5)',
              AGE_TONE[picture.age],
            )}
          >
            <FontAwesomeIcon
              icon={faClock}
              aria-hidden="true"
              className={cn('h-3', picture.age === 'fresh' && 'text-fg2')}
            />
            {/* Where both don't fit on a line, how long ago starts the next one, under the words. */}
            <span className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-(--space-3)">
              <span>{pictureWhen(picture, now)}</span>
              <span>{agoWords(picture.changedAt, now)}</span>
            </span>
          </p>
        )}

        <div className="flex flex-col gap-(--space-3) p-(--space-4) max-md:px-(--space-5)">
          <div className="flex items-start gap-(--space-3)">
            <div className="min-w-0 flex-1">
              <h3 className="m-0 text-[1.0625rem] leading-tight font-semibold text-fg [overflow-wrap:anywhere]">
                {cam.name}
              </h3>
              {where !== null && (
                <p className="m-0 mt-(--space-1) text-row leading-normal text-fg2">{where}</p>
              )}
            </div>
            {site !== null && <SiteLink url={site} iconOnly={phone} />}
          </div>
          <Says {...open} />
          {shows.as !== 'off' && (
            <p className="m-0 text-assist leading-normal text-fg2">{ONE_VIEW}</p>
          )}
          {credit !== null && (shows.as === 'picture' || shows.as === 'video') && (
            <p className="m-0 text-assist leading-normal text-fg3">{credit}</p>
          )}
        </div>

        <div className="flex min-h-13.5 shrink-0 flex-wrap items-center justify-between gap-x-(--space-5) gap-y-(--space-2) border-0 border-t border-solid border-line px-(--space-4) py-(--space-2_5) max-md:px-(--space-5)">
          <Button
            variant="bare"
            size="sm"
            data-attr="cams-ask-wrong"
            data-panel-trigger={camAskKey(cam._id)}
            onClick={() => onAsk('wrong')}
            className="text-fg2 max-md:min-h-11"
          >
            <FontAwesomeIcon icon={faFlag} aria-hidden="true" />
            Something’s wrong
          </Button>
          {onSuggest !== undefined && <SuggestCamButton another onOpen={onSuggest} />}
        </div>
      </CamsBody>

      {large && (
        <CamFullScreen
          {...open}
          where={where}
          credit={credit}
          opener={fullScreen}
          {...(place ? { place } : {})}
          onClose={() => onLarge(false)}
        />
      )}
    </>
  );
}
