import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBullseyeArrow, faLocationDot } from '@fortawesome/sharp-light-svg-icons';

import { cn } from '@/lib/utils';

import { Avatar } from '../../kit/avatar';
import { Button } from '../../kit/button';
import { Section } from '../../kit/section-slug';
import { PersonName } from '../../PersonName';
import { panelTriggerProps } from '../panels/panelNavigation';
import { expiresLabel } from '../panels/panelTime';
import { answeredLabel, type WantedPlace } from './latestModel';

/**
 * *Wanted near you* (boards 4.16, 4.17): the places skaters are asking a fresh look at, under
 * Recommended. Each place gathers every open bounty on it ("3 open bounties" — each person's ask is
 * its own), names who asked first, and opens that bounty over its lake on the map. **The whole
 * section is absent when there are none** (4.17): no heading, no empty line — except where it's a
 * whole pane of its own (a phone's Wanted tab), which can't open on nothing.
 *
 * `compact` is one line a place, for where it leads the feed: three full cards there would push
 * every report off the first screen. The bounty itself says who asked and when it runs out.
 */
export function WantedColumn({
  places,
  now,
  onOpenBounty,
  compact = false,
  ownPane = false,
}: {
  places: readonly WantedPlace[] | undefined;
  now: number;
  onOpenBounty: (bountyId: string) => void;
  /** One line a place, over the feed. */
  compact?: boolean;
  /** The section is all its pane shows, so it says so when nobody's asking. */
  ownPane?: boolean;
}) {
  if (places === undefined) return null;
  if (places.length === 0) {
    if (!ownPane) return null;
    return (
      <Section title="Wanted near you" data-slot="latest-wanted">
        <p data-slot="latest-wanted-empty" className="m-0 text-body leading-body text-fg2">
          Nobody’s asking for a report right now. Curious about a lake? Open it and post a bounty.
        </p>
      </Section>
    );
  }
  if (compact) {
    return (
      <Section title="Wanted near you" data-slot="latest-wanted">
        <div className="flex flex-col border border-solid border-line2">
          {places.map((place) => (
            <WantedLine key={place.key} place={place} onOpenBounty={onOpenBounty} />
          ))}
        </div>
      </Section>
    );
  }
  return (
    <Section title="Wanted near you" data-slot="latest-wanted">
      <p className="m-0 text-assist text-fg2 [text-wrap:pretty]">
        Skaters asking for a fresh look. A report there answers it.
      </p>
      {places.map((place) => (
        <WantedCard key={place.key} place={place} now={now} onOpenBounty={onOpenBounty} />
      ))}
    </Section>
  );
}

/** "3 open bounties". */
function OpenCount({ count, className }: { count: number; className?: string }) {
  return (
    <span className={cn('ml-auto text-assist whitespace-nowrap text-fg2', className)}>
      <b className="font-semibold text-fg">{count}</b> open {count === 1 ? 'bounty' : 'bounties'}
    </span>
  );
}

function WantedLine({
  place,
  onOpenBounty,
}: {
  place: WantedPlace;
  onOpenBounty: (bountyId: string) => void;
}) {
  return (
    <button
      type="button"
      data-slot="wanted-line"
      data-attr="latest-wanted-open"
      {...panelTriggerProps('bounty', place.bountyId)}
      aria-label={`Open the bounty at ${place.place} on the map`}
      onClick={() => onOpenBounty(place.bountyId)}
      className="ph-no-capture flex min-h-btn cursor-pointer items-center gap-(--space-3) border-0 border-line2 border-solid bg-transparent px-(--space-3_5) py-(--space-2) text-left text-body text-fg outline-none hover:bg-lift-03 focus-visible:shadow-focus [&+&]:border-t"
    >
      <FontAwesomeIcon
        icon={faBullseyeArrow}
        aria-hidden="true"
        className="h-4 shrink-0 text-fg1"
      />
      <span className="min-w-0">
        <span className="font-semibold">{place.place}</span>
        {place.lake !== null && <span className="text-assist text-fg2"> · {place.lake}</span>}
      </span>
      <OpenCount count={place.count} />
    </button>
  );
}

function WantedCard({
  place,
  now,
  onOpenBounty,
}: {
  place: WantedPlace;
  now: number;
  onOpenBounty: (bountyId: string) => void;
}) {
  return (
    <div
      data-slot="wanted-card"
      className="ph-no-capture flex flex-col gap-(--space-3) border border-solid border-line2 p-(--space-3_5)"
    >
      <div className="flex items-start gap-(--space-3)">
        <FontAwesomeIcon icon={faBullseyeArrow} aria-hidden="true" className="mt-1 h-4 text-fg1" />
        <div className="flex min-w-0 flex-col">
          <span className="font-semibold text-fg">{place.place}</span>
          {place.lake !== null && <span className="text-assist text-fg2">{place.lake}</span>}
        </div>
        <OpenCount count={place.count} />
      </div>
      {place.firstAsker !== null && (
        <span className="flex items-center gap-(--space-2) text-assist text-fg2">
          <Avatar
            size="sm"
            name={place.firstAsker.displayName}
            {...(place.firstAsker.profileImageUrl !== undefined
              ? { src: place.firstAsker.profileImageUrl }
              : {})}
          />
          <span className="min-w-0">
            Asked first by{' '}
            <PersonName className="text-fg">{place.firstAsker.displayName}</PersonName>
          </span>
        </span>
      )}
      <span className="text-assist text-fg2">
        {expiresLabel(place.expiresAt, now)} · {answeredLabel(place.answered)}
      </span>
      <Button
        size="sm"
        className="self-start"
        data-attr="latest-wanted-open"
        {...panelTriggerProps('bounty', place.bountyId)}
        aria-label={`Open the bounty at ${place.place} on the map`}
        onClick={() => onOpenBounty(place.bountyId)}
      >
        <FontAwesomeIcon icon={faLocationDot} aria-hidden="true" className="h-3" />
        Open on the map
      </Button>
    </div>
  );
}
