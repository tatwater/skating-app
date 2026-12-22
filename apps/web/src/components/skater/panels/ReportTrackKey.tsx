import { personNameClass } from '@/components/PersonName';
import { cn } from '@/lib/utils';
import { DeviceCredit } from '../credit/DeviceCredit';
import { MapFloat } from '../map/MapFloat';

/**
 * **The report map's key** (board 6b): over the region map while a report is open, naming the line
 * it draws — *Kate's track* — and, for a skate a watch recorded, *Recorded on Garmin fēnix 8*
 * beneath it. Only while the report draws a track; a track with no device credit names the track
 * alone. The credit is the one the server serves for the report's path, drawn as given.
 */

/** Who the track is named for: the viewer's own, the author by first name, or neither. */
export interface TrackKeyAuthor {
  own: boolean;
  /** The author's display name; `null` while it loads. */
  displayName: string | null;
  /** An erased account is never named. */
  deleted?: boolean;
}

/** The key's title: *Your track*, *Kate's track*, or *The skater's track* with no name to give. */
export function trackKeyTitle({ own, displayName, deleted }: TrackKeyAuthor): string {
  if (own) return 'Your track';
  const first = deleted ? '' : (displayName?.trim().split(/\s+/)[0] ?? '');
  return first === '' ? 'The skater’s track' : `${first}’s track`;
}

/** The plate itself: the track's swatch and name, and the device beneath. Props only. */
export function TrackKeyPlate({
  title,
  credit,
  className,
}: {
  title: string;
  credit?: string | null;
  className?: string;
}) {
  return (
    <div
      data-slot="track-key"
      className={cn(
        'flex w-max max-w-full flex-col gap-(--space-2) border border-solid border-line bg-plate px-(--space-4) py-(--space-3)',
        className,
      )}
    >
      <span className="flex items-center gap-(--space-3)">
        <b aria-hidden="true" className="block h-0.5 w-4 shrink-0 bg-acc" />
        {/* It names a person: kept out of analytics like every name (it floats outside the card). */}
        <span
          className={cn(
            'text-kick leading-none font-semibold tracking-kick text-fg uppercase',
            personNameClass,
          )}
        >
          {title}
        </span>
      </span>
      {/* Wraps rather than truncating on a narrow map: the device is never cut short. */}
      <DeviceCredit
        credit={credit}
        lead="recordedOn"
        className="text-assist leading-body whitespace-normal! [overflow-wrap:anywhere]"
      />
    </div>
  );
}

/**
 * The key, floated over the map's top left, clear of the dock's column at the top right. Not on a
 * phone, where the report's card covers the map and the key would sit over the card's head. Nothing
 * without a track to name.
 */
export function ReportTrackKey({
  hasTrack,
  author,
  credit,
}: {
  hasTrack: boolean;
  author: TrackKeyAuthor;
  credit?: string | null;
}) {
  if (!hasTrack) return null;
  return (
    <MapFloat className="max-md:hidden md:top-(--space-4) md:bottom-auto md:max-w-[calc(100%-3*var(--space-4)-var(--spacing-btn))]">
      <TrackKeyPlate title={trackKeyTitle(author)} credit={credit} />
    </MapFloat>
  );
}
