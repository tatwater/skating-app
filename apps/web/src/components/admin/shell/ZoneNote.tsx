import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';
import { zoneNote } from './timeWords';

type ZoneNoteProps = Omit<ComponentProps<'span'>, 'children'> &
  (
    | {
        /** The instant the zone is named at (its name moves with daylight saving); the page's clock. */
        now: number;
        /** The zone the page writes its times in; the viewer's own when absent. */
        timeZone?: string | undefined;
        children?: never;
      }
    | {
        /** The note's words when a page's model already wrote them (`zoneNote`, or the Ledger's). */
        children: string;
        now?: never;
        timeZone?: never;
      }
  );

/**
 * **A page head's one zone note** — *Times in EST* — said once, so no time on the page carries its
 * zone. Quiet, in the head's kicker ink. A chart or tile drawn from stored UTC days says so itself.
 *
 * It gives way first: in a narrow list column's head it shrinks before the page's word or kicker
 * does (cut, its whole text its title), so a head never grows a line or widens its column for it.
 */
export function ZoneNote({ now, timeZone, children, className, ...props }: ZoneNoteProps) {
  const words = children ?? zoneNote(now ?? 0, timeZone);
  return (
    <span
      data-slot="zone-note"
      title={words}
      className={cn(
        'min-w-0 shrink-[999] truncate text-kick leading-none font-medium tracking-kick text-fg3 uppercase',
        className,
      )}
      {...props}
    >
      {words}
    </span>
  );
}
