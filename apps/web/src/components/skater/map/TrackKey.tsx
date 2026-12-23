import { personNameClass } from '@/components/PersonName';
import { cn } from '@/lib/utils';
import { DeviceCredit } from '../credit/DeviceCredit';
import type { MapTrackKey } from './mapSpec';

/**
 * **The key for one report's track** (board 6b): whose line the map draws, *Kate's track*, in the
 * depth legend's own heading style with the line's swatch, and, for a skate a watch recorded,
 * *Recorded on Garmin fēnix 8* beneath it. A section of the map's bottom-left card
 * (`MapDockControls`), over the depth when the lake has one. The credit is the one the server serves
 * for the report's path, drawn as given.
 */
export function TrackKey({
  title,
  credit,
  className,
}: Pick<MapTrackKey, 'title' | 'credit'> & { className?: string }) {
  return (
    <div data-slot="track-key" className={cn('flex flex-col gap-[7px] px-3 py-2.5', className)}>
      <span className="flex items-center gap-(--space-2)">
        <b aria-hidden="true" className="block h-0.5 w-4.5 shrink-0 bg-acc" />
        {/* It names a person: kept out of analytics like every name. */}
        <span
          className={cn(
            'text-[0.625rem] leading-none font-medium tracking-kick text-fg3 uppercase',
            personNameClass,
          )}
        >
          {title}
        </span>
      </span>
      {/* Wraps rather than truncating: the device is never cut short. */}
      <DeviceCredit
        credit={credit}
        lead="recordedOn"
        className="text-assist leading-tight whitespace-normal! [overflow-wrap:anywhere] [&>span]:text-fg2"
      />
    </div>
  );
}
