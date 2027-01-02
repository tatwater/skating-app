import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowUpRightFromSquare } from '@fortawesome/sharp-light-svg-icons';
import { useState } from 'react';
import { cn } from '@/lib/utils';
import { CamDrawing, type LakeOutline } from './CamDrawing';
import { LiveDot } from './CamParts';
import { AGE_TONE, agoWords, offWord } from './camWords';
import type { LakeCamView } from './useLakeCams';

/** A row of cameras: as tall as a finger, lit under a pointer. */
export const CAM_ROW =
  'flex min-h-15.5 items-center gap-(--space-3_5) px-(--space-4) py-(--space-2) text-fg no-underline outline-none hover:bg-raise focus-visible:inset-ring-2 focus-visible:inset-ring-fg max-md:px-(--space-5)';

/** What a row says of a camera: what it last saw, its name and place, and how old or live that is. */
export function CamRow({
  cam,
  outline,
  now,
  playing = false,
}: {
  cam: LakeCamView;
  outline: LakeOutline | null;
  now: number;
  /** Its player is open beside this row: what's on in it may be hours old. */
  playing?: boolean;
}) {
  return (
    <>
      <Thumb cam={cam} outline={outline} />
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            'block text-body leading-snug font-medium [overflow-wrap:anywhere]',
            cam.shows.as === 'off' && offWord(cam.shows) === 'Off' && 'text-fg3',
          )}
        >
          {cam.name}
        </span>
        {cam.place !== null && (
          <span className="mt-(--space-0_5) block text-assist leading-snug text-fg2">
            {cam.place}
          </span>
        )}
      </span>
      <Corner shows={cam.shows} now={now} playing={playing} />
    </>
  );
}

/** The picture small, or our drawing where there's none to show. The row's words say the rest. */
function Thumb({ cam, outline }: { cam: LakeCamView; outline: LakeOutline | null }) {
  const [broken, setBroken] = useState<string | null>(null);
  const { shows } = cam;
  return (
    <span className="block h-11.5 w-20.5 shrink-0 overflow-hidden bg-raise">
      {shows.as === 'picture' && broken !== shows.url ? (
        <img
          src={shows.url}
          alt=""
          loading="lazy"
          onError={() => setBroken(shows.url)}
          className="block size-full object-cover"
        />
      ) : (
        <CamDrawing cam={cam} outline={outline} size="thumb" />
      )}
    </span>
  );
}

function Corner({
  shows,
  now,
  playing,
}: {
  shows: LakeCamView['shows'];
  now: number;
  playing: boolean;
}) {
  const type = 'shrink-0 font-(family-name:--family-mono) text-mono-sm whitespace-nowrap text-fg2';
  switch (shows.as) {
    case 'picture':
      return (
        <span data-age={shows.age} className={cn(type, AGE_TONE[shows.age])}>
          {agoWords(shows.changedAt, now)}
        </span>
      );
    case 'video':
      if (playing) return <span className={cn(type, 'text-fg')}>Starts live</span>;
      return (
        <span className={cn(type, 'text-fg')}>
          <LiveDot />
          Live
        </span>
      );
    case 'link':
      return (
        <span className="shrink-0 text-fg2">
          <FontAwesomeIcon icon={faArrowUpRightFromSquare} aria-hidden="true" className="h-3.5" />
          <span className="sr-only">On the owner’s site</span>
        </span>
      );
    case 'off':
      return (
        <span className={cn(type, offWord(shows) === 'Off' && 'text-fg3')}>{offWord(shows)}</span>
      );
  }
}
