import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowUpRightFromSquare } from '@fortawesome/sharp-light-svg-icons';
import { faPlay } from '@fortawesome/sharp-solid-svg-icons';
import type { ReactNode } from 'react';
import { Button } from '@/components/kit/button';
import { cn } from '@/lib/utils';
import { clockLabel } from '../panels/panelTime';
import { INK_PRIMARY } from '../styles';
import { CamDrawing, type LakeOutline } from './CamDrawing';
import { CamPlayer } from './CamPlayer';
import { AGE_TONE, offWords, oldPictureWords, pictureAlt, siteOf } from './camWords';
import type { CamShowing, LakeCamView } from './useLakeCams';
import type { LiveStart } from './useLiveStart';

/** What the card and the full screen both draw of a camera: the thing itself, and what's said about it. */

/** A camera as it's open: what both views need to draw it. */
export interface OpenCam {
  cam: LakeCamView;
  outline: LakeOutline | null;
  now: number;
  /** Its picture, if it has one that loads. */
  picture: CamShowing<'picture'> | null;
  onBroken: (url: string) => void;
  start: LiveStart;
  /** Playing, or about to: said from the start, so its words don't change under a reader. */
  live: boolean;
}

/** What goes in the camera's place: the player, the picture, or our drawing with what there is to press. */
export function CamShows({ cam, outline, now, picture, onBroken, start }: OpenCam) {
  const { shows } = cam;
  if (picture !== null) {
    return (
      <img
        src={picture.url}
        alt={pictureAlt(cam.name, picture, now)}
        onError={() => onBroken(picture.url)}
        className="block size-full object-contain"
      />
    );
  }
  if (shows.as === 'video') {
    if (start.playing) {
      return <CamPlayer key={shows.videoId} videoId={shows.videoId} name={cam.name} />;
    }
    return (
      <OnDrawing cam={cam} outline={outline}>
        {start.waits && (
          <Button
            variant="primary"
            className={INK_PRIMARY}
            data-attr="cams-watch"
            onClick={start.watch}
          >
            <FontAwesomeIcon icon={faPlay} aria-hidden="true" />
            Watch live
          </Button>
        )}
      </OnDrawing>
    );
  }
  return (
    <OnDrawing cam={cam} outline={outline}>
      {shows.as === 'link' && (
        <SiteLink url={shows.url} primary>
          Open {siteOf(shows.url)}
        </SiteLink>
      )}
    </OnDrawing>
  );
}

/** Live, in the words' own color: a dot is never the only thing that says it. */
export function LiveDot() {
  return (
    <i aria-hidden="true" className="me-(--space-2) inline-block size-1.75 rounded-full bg-fg" />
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

/** The owner's own site, always in a tab of its own. */
export function SiteLink({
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
export function Says({ cam: { shows, ownerName, checked }, now, picture, live }: OpenCam) {
  const line = 'm-0 text-row leading-normal';
  switch (shows.as) {
    case 'picture': {
      if (picture === null) return <p className={cn(line, 'text-fg1')}>The picture didn’t load.</p>;
      const old = oldPictureWords(shows, now);
      return old === null ? null : <p className={cn(line, AGE_TONE[shows.age])}>{old}</p>;
    }
    case 'video':
      // The player can be dragged hours back and never tells us: beside it we say how it starts, not what's on.
      if (live) {
        return (
          <p className={cn(line, 'text-fg1')}>
            <span className="text-fg">It starts live.</span>{' '}
            {ownerName === null ? 'Plays from YouTube.' : `From ${ownerName}, on YouTube.`}
          </p>
        );
      }
      return (
        <p className={cn(line, 'text-fg1')}>
          <LiveDot />
          <span className="text-fg">Live</span>
          {` when we checked at ${clockLabel(shows.confirmedAt)}. Plays from YouTube.`}
        </p>
      );
    case 'link':
      return (
        <p className={cn(line, 'text-fg1')}>
          This one only plays on the owner’s own site, so it opens in a new tab.
        </p>
      );
    case 'off': {
      const { off, next } = offWords(shows, now, checked);
      return (
        <>
          <p className="m-0 text-body leading-normal text-fg">{off}</p>
          <p className="m-0 text-assist leading-normal text-fg2">{next}</p>
        </>
      );
    }
  }
}
