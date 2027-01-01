import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faStar } from '@fortawesome/sharp-solid-svg-icons';
import {
  ACCIDENT_READ,
  ACCIDENT_STRIP_TITLE,
  buildFeedCardView,
  type FeedCardData,
} from '@skating/core';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { useUnits } from '@/lib/units';
import { BodySilhouette } from '../../BodySilhouette';
import { Button } from '../../kit/button';
import { Section } from '../../kit/section-slug';
import { PersonName } from '../../PersonName';
import { HazardMarks, ThinIceMark } from '../cards/ReportChips';
import { navLinkProps } from '../chrome';
import { panelTriggerProps } from '../panels/panelNavigation';
import { dayLabel } from '../panels/panelTime';

/**
 * *Went through the ice* (D503), above Recommended: at most two recent accidents, on lakes the reader
 * favorited or could drive to (`accidents.strip`). Like Recommended it is its own read, and the page
 * takes its reports out of the list below. It draws nothing when it has nothing, and nothing anywhere
 * says that nobody has gone in (D3).
 *
 * A card names the lake, the day and whose report it is. How anyone is stays off it.
 */
export function AccidentStrip({
  cards,
  now,
  reportHref,
  onOpenReport,
  onHide,
}: {
  cards: readonly FeedCardData[];
  now: number;
  reportHref: (reportId: string) => string;
  onOpenReport: (reportId: string) => void;
  onHide: (reportId: string) => void;
}) {
  if (cards.length === 0) return null;
  return (
    <Section title={ACCIDENT_STRIP_TITLE} data-slot="latest-accidents">
      {cards.map((card) => (
        <AccidentCard
          key={card.reportId}
          card={card}
          now={now}
          reportHref={reportHref}
          onOpenReport={onOpenReport}
          onHide={onHide}
        />
      ))}
    </Section>
  );
}

function AccidentCard({
  card,
  now,
  reportHref,
  onOpenReport,
  onHide,
}: {
  card: FeedCardData;
  now: number;
  reportHref: (reportId: string) => string;
  onOpenReport: (reportId: string) => void;
  onHide: (reportId: string) => void;
}) {
  const view = buildFeedCardView(card, now, useUnits());
  const link = navLinkProps(reportHref(card.reportId), () => onOpenReport(card.reportId));
  const day = dayLabel(card.skateEndTime, now);
  const place = view.locationPrimary;
  return (
    <div
      data-slot="accident-card"
      className="relative border border-s-(length:--stroke-note) border-solid border-line2 border-s-warn"
    >
      <a
        href={link.href}
        onClick={link.onClick}
        {...panelTriggerProps('report', card.reportId)}
        data-attr="latest-accident"
        aria-label={[
          `${ACCIDENT_STRIP_TITLE}: ${place}, ${day}`,
          view.thinIceLabel,
          ...view.hazardLabels,
          ACCIDENT_READ,
        ]
          .filter((part) => part !== null)
          .join('. ')}
        className="ph-no-capture flex flex-col gap-(--space-2) p-(--space-3_5) text-inherit no-underline outline-none hover:bg-lift-03 focus-visible:shadow-focus"
      >
        {/* Room at the end of the first line for the button that sits over it. */}
        <span className="flex items-center gap-(--space-3) pe-(--space-14)">
          {card.silhouette !== undefined && (
            <span className="flex size-10 shrink-0 items-center justify-center">
              <BodySilhouette data={card.silhouette} size={40} />
            </span>
          )}
          <span className="flex min-w-0 flex-col">
            <span className="flex items-center gap-(--space-1_5) font-semibold text-fg">
              {view.isFavorite && (
                <span role="img" aria-label="Favorite" className="flex shrink-0 text-star">
                  <FontAwesomeIcon icon={faStar} aria-hidden="true" className="h-3" />
                </span>
              )}
              <span className="[overflow-wrap:anywhere]">{place}</span>
            </span>
            {view.locationSecondary !== null && (
              <span className="text-assist text-fg2">{view.locationSecondary}</span>
            )}
            <span className="text-assist text-fg2">
              {day} · <PersonName>{card.author.displayName}</PersonName>
            </span>
          </span>
        </span>
        {(view.thinIceLabel !== null || view.hazardLabels.length > 0) && (
          <span className="flex flex-wrap gap-(--space-1_5)">
            {view.thinIceLabel !== null && <ThinIceMark label={view.thinIceLabel} />}
            <HazardMarks labels={view.hazardLabels} />
          </span>
        )}
        <span className="text-assist font-medium text-fg underline decoration-line2 underline-offset-[3px]">
          {ACCIDENT_READ}
        </span>
      </a>
      <Button
        size="xs"
        className="absolute top-(--space-3) right-(--space-3)"
        data-attr="latest-accident-hide"
        aria-label={`${ACCIDENT_WEB_WORDS.hide}: ${place}`}
        onClick={() => onHide(card.reportId)}
      >
        {ACCIDENT_WEB_WORDS.hide}
      </Button>
    </div>
  );
}
