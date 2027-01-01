import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowUpRightFromSquare,
  faChevronLeft,
  faChevronRight,
  faClock,
  faExpand,
  faFlag,
  faXmark,
} from '@fortawesome/sharp-light-svg-icons';
import { faPlay } from '@fortawesome/sharp-solid-svg-icons';
import { type ReactNode, type Ref, useRef, useState } from 'react';
import { Button } from '@/components/kit/button';
import { cn } from '@/lib/utils';
import { clockLabel } from '../panels/panelTime';
import { INK_PRIMARY } from '../styles';
import { CamDrawing, type LakeOutline } from './CamDrawing';
import { CamFullScreen } from './CamFullScreen';
import { CamPlayer } from './CamPlayer';
import {
  AGE_TONE,
  agoWords,
  creditWords,
  ONE_VIEW,
  offWords,
  oldPictureWords,
  pictureAlt,
  pictureWhen,
  siteOf,
  whereWords,
} from './camWords';
import type { LakeCamView } from './useLakeCams';
import { useLiveStart } from './useLiveStart';

/**
 * A lake's cameras, one open (boards 1.2–1.6, 2.2–2.6): what it shows, how old that is, whose it is,
 * and the two things to say about it. The picture's own time sits under it, never on it.
 */

export type CamAskKind = 'wrong' | 'mine';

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

function HeadButton({
  label,
  icon,
  attr,
  onClick,
}: {
  label: string;
  icon: typeof faXmark;
  attr: string;
  onClick: () => void;
}) {
  return (
    <Button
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

/** What's under the head. In the plate it scrolls by itself; on a phone the sheet does. */
export function CamsBody({ children }: { children: ReactNode }) {
  return (
    <div data-slot="cams-body" className="flex flex-col md:min-h-0 md:overflow-y-auto">
      {children}
    </div>
  );
}

/** Live, in the words' own color: a dot is never the only thing that says it. */
export function LiveDot() {
  return (
    <i aria-hidden="true" className="me-(--space-2) inline-block size-1.75 rounded-full bg-fg" />
  );
}

/** The camera's place on the plate: a picture's shape, and never under the least a player may be. */
function Stage({ ref, children }: { ref?: Ref<HTMLDivElement>; children: ReactNode }) {
  return (
    <div
      ref={ref}
      data-slot="cam-stage"
      className="relative aspect-video min-h-[12.5rem] w-full shrink-0 overflow-hidden bg-raise"
    >
      {children}
    </div>
  );
}

/** Our drawing with one thing to press on it. */
function OnDrawing({
  cam,
  outline,
  children,
}: {
  cam: LakeCamView;
  outline: LakeOutline | null;
  children?: ReactNode;
}) {
  return (
    <>
      <CamDrawing cam={cam} outline={outline} />
      {children && (
        <div className="absolute inset-x-(--space-4) bottom-(--space-5) flex justify-center">
          {children}
        </div>
      )}
    </>
  );
}

export interface CamViewerProps {
  cam: LakeCamView;
  outline: LakeOutline | null;
  now: number;
  phone?: boolean;
  /** Which of the lake's cameras this is, when it has several. */
  place?: { index: number; total: number; onStep: (by: -1 | 1) => void; onList: () => void };
  onAsk: (kind: CamAskKind) => void;
  /** The one last asked, whose button takes the focus back as its form closes. */
  asked?: CamAskKind | undefined;
  onClose: () => void;
}

export function CamViewer({
  cam,
  outline,
  now,
  phone = false,
  place,
  onAsk,
  asked = 'wrong',
  onClose,
}: CamViewerProps) {
  const { shows } = cam;
  // Each is for one thing only, by its address: the next camera, a new stream and a new picture start over,
  // and so does this one on coming back to it.
  const [broken, setBroken] = useState<string | null>(null);
  const [large, setLarge] = useState<string | null>(null);
  const player = useRef<HTMLDivElement>(null);
  const streamKey = shows.as === 'video' ? `${cam._id} ${shows.videoId}` : null;
  const { playing, startsItself, stage, watch } = useLiveStart(streamKey);
  // Said from the start of one that's about to play, so its words don't change under a reader.
  const live = playing || (streamKey !== null && startsItself);
  const picture = shows.as === 'picture' && broken !== shows.url ? shows : null;
  if (large !== null && (large !== cam._id || picture === null)) setLarge(null);
  const credit = creditWords(cam);
  const where = whereWords(cam, !live);
  const site = shows.as === 'off' || shows.as === 'link' ? null : cam.pageUrl;
  const canFill = playing && typeof document !== 'undefined' && document.fullscreenEnabled === true;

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
              aria-label={`${place.index + 1} of ${place.total}. See them all`}
              onClick={place.onList}
              className="mx-0 px-(--space-1_5) font-(family-name:--family-mono) text-mono-sm font-medium tracking-normal normal-case max-md:min-h-btn"
            >
              {place.index + 1} of {place.total}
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
        {/* Its place is kept where there's nothing to open large, so the arrows stay under a pointer going through them. */}
        {picture === null && !canFill && place !== undefined && (
          <span
            aria-hidden="true"
            data-slot="cam-no-full-screen"
            className="size-btn-sm max-md:size-btn"
          />
        )}
        {(picture !== null || canFill) && (
          <HeadButton
            label="Full screen"
            icon={faExpand}
            attr="cams-full-screen"
            onClick={() => {
              if (picture !== null) setLarge(cam._id);
              // The browser may say no, and the player has a button of its own.
              else void player.current?.requestFullscreen().catch(() => {});
            }}
          />
        )}
      </CamsHead>

      <CamsBody>
        {shows.as === 'video' ? (
          <Stage ref={stage}>
            {playing ? (
              <CamPlayer key={streamKey} ref={player} videoId={shows.videoId} name={cam.name} />
            ) : (
              <OnDrawing cam={cam} outline={outline}>
                {!startsItself && (
                  <Button
                    variant="primary"
                    className={INK_PRIMARY}
                    data-attr="cams-watch"
                    onClick={watch}
                  >
                    <FontAwesomeIcon icon={faPlay} aria-hidden="true" />
                    Watch live
                  </Button>
                )}
              </OnDrawing>
            )}
          </Stage>
        ) : shows.as === 'link' ? (
          <Stage>
            <OnDrawing cam={cam} outline={outline}>
              <SiteLink url={shows.url} primary>
                Open {siteOf(shows.url)}
              </SiteLink>
            </OnDrawing>
          </Stage>
        ) : picture !== null ? (
          <>
            <Stage>
              <img
                src={picture.url}
                alt={pictureAlt(cam.name, picture, now)}
                onError={() => setBroken(picture.url)}
                className="block size-full object-contain"
              />
            </Stage>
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
          </>
        ) : (
          <Stage>
            <OnDrawing cam={cam} outline={outline} />
          </Stage>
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
          <Says cam={cam} now={now} live={live} broken={shows.as === 'picture' && !picture} />
          {shows.as !== 'off' && (
            <p className="m-0 text-assist leading-normal text-fg2">{ONE_VIEW}</p>
          )}
          {credit !== null && (shows.as === 'picture' || shows.as === 'video') && (
            <p className="m-0 text-assist leading-normal text-fg3">{credit}</p>
          )}
        </div>

        <div className="flex min-h-13.5 shrink-0 flex-wrap items-center gap-x-(--space-5) gap-y-(--space-2) border-0 border-t border-solid border-line px-(--space-4) py-(--space-2_5) max-md:px-(--space-5)">
          <AskButton
            kind="wrong"
            onAsk={onAsk}
            {...(asked === 'wrong' ? { returnKey: camAskKey(cam._id) } : {})}
          >
            <FontAwesomeIcon icon={faFlag} aria-hidden="true" />
            Something’s wrong
          </AskButton>
          <AskButton
            kind="mine"
            onAsk={onAsk}
            {...(asked === 'mine' ? { returnKey: camAskKey(cam._id) } : {})}
          >
            It’s my camera
          </AskButton>
        </div>
      </CamsBody>

      {large !== null && picture !== null && (
        <CamFullScreen
          name={cam.name}
          picture={picture}
          credit={credit}
          now={now}
          onClose={() => setLarge(null)}
        />
      )}
    </>
  );
}

function AskButton({
  kind,
  returnKey,
  onAsk,
  children,
}: {
  kind: CamAskKind;
  returnKey?: string;
  onAsk: (kind: CamAskKind) => void;
  children: ReactNode;
}) {
  return (
    <Button
      variant="bare"
      size="sm"
      data-attr={`cams-ask-${kind}`}
      data-panel-trigger={returnKey}
      onClick={() => onAsk(kind)}
      className="text-fg2 last:ms-auto max-md:min-h-11"
    >
      {children}
    </Button>
  );
}

/** The owner's own site, always in a tab of its own. */
function SiteLink({
  url,
  primary = false,
  iconOnly = false,
  children,
}: {
  url: string;
  primary?: boolean;
  iconOnly?: boolean;
  children?: ReactNode;
}) {
  const site = siteOf(url);
  return (
    <Button
      variant={primary ? 'primary' : iconOnly ? 'bare' : 'outline'}
      size={primary ? 'default' : iconOnly ? 'icon' : 'xs'}
      nativeButton={false}
      role="link"
      data-attr="cams-site"
      aria-label={iconOnly ? `${site} (opens in a new tab)` : undefined}
      className={cn(
        'min-w-0 max-w-full *:data-[slot=label]:min-w-0 *:data-[slot=label]:flex-nowrap',
        primary && INK_PRIMARY,
        !primary && 'max-w-1/2 shrink',
      )}
      render={<a href={url} target="_blank" rel="noopener noreferrer" />}
    >
      {!iconOnly && <span className="truncate">{children ?? site}</span>}
      <FontAwesomeIcon icon={faArrowUpRightFromSquare} aria-hidden="true" />
      {!iconOnly && <span className="sr-only">(opens in a new tab)</span>}
    </Button>
  );
}

/** What there is to say about the state it's in. */
function Says({
  cam: { shows, ownerName, kind },
  now,
  live,
  broken,
}: {
  cam: LakeCamView;
  now: number;
  live: boolean;
  broken: boolean;
}) {
  const line = 'm-0 text-row leading-normal';
  switch (shows.as) {
    case 'picture': {
      if (broken) return <p className={cn(line, 'text-fg1')}>The picture didn’t load.</p>;
      const old = oldPictureWords(shows, now);
      return old === null ? null : <p className={cn(line, AGE_TONE[shows.age])}>{old}</p>;
    }
    case 'video':
      return (
        <p className={cn(line, 'text-fg1')}>
          <LiveDot />
          <span className="text-fg">Live</span>
          {live
            ? `${ownerName === null ? '' : ` from ${ownerName}`}, on YouTube`
            : ` when we checked at ${clockLabel(shows.confirmedAt)}. Plays from YouTube.`}
        </p>
      );
    case 'link':
      return (
        <p className={cn(line, 'text-fg1')}>
          This one only plays on the owner’s own site, so it opens in a new tab.
        </p>
      );
    case 'off': {
      const { off, next } = offWords(shows, now, kind);
      return (
        <>
          <p className="m-0 text-body leading-normal text-fg">{off}</p>
          <p className="m-0 text-assist leading-normal text-fg2">{next}</p>
        </>
      );
    }
  }
}
