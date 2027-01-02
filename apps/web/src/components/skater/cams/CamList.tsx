import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowUpRightFromSquare } from '@fortawesome/sharp-light-svg-icons';
import { useState } from 'react';
import { Button } from '@/components/kit/button';
import { cn } from '@/lib/utils';
import { CamDrawing, type LakeOutline } from './CamDrawing';
import { CamsBody, CamsHead, LiveDot } from './CamViewer';
import { AGE_TONE, agoWords } from './camWords';
import type { LakeCamView } from './useLakeCams';

export interface CamListProps {
  /** The ones to list: all of the lake's, or those standing on one spot. */
  cams: readonly LakeCamView[];
  lakeName: string;
  outline: LakeOutline | null;
  now: number;
  phone?: boolean;
  /** Where a row goes. */
  linkTo: (cam: LakeCamView) => React.ComponentProps<'a'>;
  /** Given for one spot's: how many the lake has, and the way to them. */
  all?: { total: number; onAll: () => void };
  onClose: () => void;
}

/** A lake with many (board 2.1): each camera, what it last saw, and how old that is. */
export function CamList({
  cams,
  lakeName,
  outline,
  now,
  phone = false,
  linkTo,
  all,
  onClose,
}: CamListProps) {
  return (
    <>
      <CamsHead phone={phone} onClose={onClose}>
        <span className="me-(--space-1_5) min-w-0 truncate ps-(--space-3) font-(family-name:--family-mono) text-mono-sm text-fg2">
          {cams.length} {all ? 'here' : `on ${lakeName}`}
        </span>
      </CamsHead>
      <CamsBody>
        <ul className="m-0 flex list-none flex-col border-0 border-t border-solid border-line p-0">
          {cams.map((cam) => (
            <li
              key={cam._id}
              className="border-0 border-b border-dotted border-line2 mx-(--space-4) last:border-b-0 max-md:mx-(--space-5)"
            >
              <a
                {...linkTo(cam)}
                data-attr="cams-open"
                className="-mx-(--space-4) flex min-h-15.5 items-center gap-(--space-3_5) px-(--space-4) py-(--space-2) text-fg no-underline outline-none hover:bg-raise focus-visible:inset-ring-2 focus-visible:inset-ring-fg max-md:-mx-(--space-5) max-md:px-(--space-5)"
              >
                <Thumb cam={cam} outline={outline} />
                <span className="min-w-0 flex-1">
                  <span
                    className={cn(
                      'block text-body leading-snug font-medium [overflow-wrap:anywhere]',
                      cam.shows.as === 'off' && 'text-fg3',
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
                <Corner shows={cam.shows} now={now} />
              </a>
            </li>
          ))}
        </ul>
      </CamsBody>
      {all && (
        <div className="shrink-0 border-0 border-t border-solid border-line px-(--space-4) py-(--space-2_5) max-md:px-(--space-5)">
          <Button size="sm" data-attr="cams-all" onClick={all.onAll}>
            See all {all.total}
          </Button>
        </div>
      )}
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

function Corner({ shows, now }: { shows: LakeCamView['shows']; now: number }) {
  const type = 'shrink-0 font-(family-name:--family-mono) text-mono-sm whitespace-nowrap text-fg2';
  switch (shows.as) {
    case 'picture':
      return (
        <span data-age={shows.age} className={cn(type, AGE_TONE[shows.age])}>
          {agoWords(shows.changedAt, now)}
        </span>
      );
    case 'video':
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
        <span className={cn(type, 'text-fg3')}>{shows.newUntil === undefined ? 'Off' : 'New'}</span>
      );
  }
}
