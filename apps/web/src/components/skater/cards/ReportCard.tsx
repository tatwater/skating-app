import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faComment, faThumbsUp } from '@fortawesome/sharp-light-svg-icons';
import { faStar } from '@fortawesome/sharp-solid-svg-icons';
import {
  buildFeedCardView,
  type FeedCardData,
  type FeedCardView,
  seenOffIce,
  shownAudience,
  waterBodyDisplayName,
} from '@skating/core';
import { useUnits } from '@/lib/units';

import { cn } from '@/lib/utils';

import { BodySilhouette } from '../../BodySilhouette';
import { Avatar } from '../../kit/avatar';
import { Badge } from '../../kit/badge';
import { PersonName } from '../../PersonName';
import { navLinkProps } from '../chrome';
import { DeviceCredit } from '../credit/DeviceCredit';
import { panelTriggerProps } from '../panels/panelNavigation';
import { skateWhen, whenLabel } from '../panels/panelTime';
import { anyClaims, Chips, ClaimBadges, warningsSaid } from './ReportChips';

/**
 * One report, as a list shows it (boards 1.2, 4.1, 6.1): the shared row that Explore's Reports tab,
 * Latest and the profile all render, so a report reads the same wherever it's met.
 *
 * **Props only** — no Convex, no router. The report is core's `FeedCardData` (what `posts.listFeed`
 * and `profiles.getPublicProfile` already send); the caller says where the card goes (`href`, a
 * real link, so a modified click opens a new tab) and what a plain click does (`onOpen`, which
 * routes in-app — pass `panelLinkState(source)` as the navigation's state so the card counts its
 * door and Back can be a step back).
 *
 * A blocked author's report still shows (D3): the name dims and says "Blocked"; the report itself is
 * never hidden or faded, because a block is not a verdict on the ice.
 */
export interface ReportCardProps {
  report: FeedCardData;
  /** The clock the age words read from: one `now` per list, so its rows agree. */
  now: number;
  /** Where the card goes: `/report/<id>`, or `/latest?report=<id>` on Latest. */
  href: string;
  /** A plain left click (a modified one follows `href` in a new tab). */
  onOpen: () => void;
  /**
   * `row`: a list's row — the face and name, then where (the lake's Reports tab, a profile).
   * `block`: a report inside a post (`FeedCard`) — the panel ground, the lake's silhouette, the day
   * and the hours, the author only when `showAuthor`.
   */
  variant?: 'row' | 'block';
  /** The author's face and name. A block inside a post leaves them to the post's head. */
  showAuthor?: boolean;
  /** The list is already this lake's (its own Reports tab): say the bay, not the lake. */
  hideBody?: boolean;
  /**
   * The post's head already names this report's device after the author (its first report's): the
   * block leaves it out. Otherwise a card without its author says *Recorded on …* itself.
   */
  creditShown?: boolean;
  /**
   * The instant whose day the post's head already says: a block skated that same day gives only its
   * hours. A list's own heading never counts, since even its "Today" is the last 24 hours.
   */
  dayShown?: number;
  /** What the author called the post it's in, where the list isn't of posts (the lake's Reports tab). */
  title?: string;
  /** The words the row quotes — the post's body or the report's notes — clamped to three lines. */
  excerpt?: string;
  /** The public counts for the row's foot, when the list carries them. */
  helpfulCount?: number;
  commentCount?: number;
  /** The server stopped counting at its cap: the count is a floor, shown as "20+". */
  helpfulCountCapped?: boolean;
  commentCountCapped?: boolean;
  /** The row is the one open beside it (Latest's center column). */
  selected?: boolean;
  /** The last row of a list carries no rule under it. */
  last?: boolean;
  /** For its post's title to be described by it. */
  id?: string;
  /** Its post's title goes to this report too, just above it: a keyboard stops there, and not here again. */
  linkedAbove?: boolean;
}

export function ReportCard({
  report,
  now,
  href,
  onOpen,
  variant = 'row',
  showAuthor = variant === 'row',
  hideBody = false,
  creditShown = false,
  dayShown,
  title,
  excerpt,
  helpfulCount,
  commentCount,
  helpfulCountCapped = false,
  commentCountCapped = false,
  selected = false,
  last = false,
  id,
  linkedAbove = false,
}: ReportCardProps) {
  // A pond nobody named still gets a heading.
  const card = buildFeedCardView(
    { ...report, bodyName: waterBodyDisplayName(report.bodyName) },
    now,
    useUnits(),
  );
  const link = navLinkProps(href, () => onOpen());
  // The label stands in for everything inside the link, so the warning marks are said in it too, and the
  // thickness after them.
  const label = [
    `Report on ${placeLine(card, hideBody) ?? card.bodyName}, ${whenLabel(card.skateEndTime, now)}`,
    ...warningsSaid(card, shownAudience(report) === 'beginner_friendly'),
    ...card.thicknessLabels,
    ...(card.thicknessSpread !== null ? [card.thicknessSpread] : []),
    ...(title !== undefined ? [title] : []),
  ].join('. ');
  return (
    <a
      id={id}
      {...(linkedAbove ? { tabIndex: -1 } : {})}
      href={link.href}
      onClick={link.onClick}
      aria-label={label}
      aria-current={selected ? 'true' : undefined}
      data-slot="report-card"
      data-variant={variant}
      data-blocked={card.blocked ? '' : undefined}
      data-attr="report-card"
      {...panelTriggerProps('report', card.reportId)}
      className={cn(
        // A whole-row link: square (it's a card), with the kit's focus ring and a lift on hover.
        'group/card block text-inherit no-underline outline-none focus-visible:shadow-focus',
        variant === 'row'
          ? [
              'flex flex-col gap-(--space-2_5) border-0 border-b border-dotted border-line2 py-(--space-4) hover:bg-lift-03',
              last && 'border-b-0',
            ]
          : // Two columns, the claims and chips under the name in the first. On a phone they take the width of both.
            'grid grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_1fr] gap-x-(--space-4) gap-y-(--space-2_5) border border-solid border-line bg-panel py-(--space-3_5) pr-(--space-3_5) pl-(--space-4) hover:border-line2 max-md:gap-x-(--space-3) max-md:px-(--space-3) max-md:py-(--space-3)',
        selected && 'bg-lift-05 shadow-[inset_2px_0_0_var(--fg)]',
      )}
    >
      {variant === 'row' ? (
        <RowBody
          card={card}
          credit={report.silhouette?.pathCredit}
          now={now}
          showAuthor={showAuthor}
          hideBody={hideBody}
          title={title}
          excerpt={excerpt}
          helpfulCount={helpfulCount}
          commentCount={commentCount}
          helpfulCountCapped={helpfulCountCapped}
          commentCountCapped={commentCountCapped}
        />
      ) : (
        <BlockBody
          card={card}
          report={report}
          now={now}
          dayShown={dayShown}
          showAuthor={showAuthor}
          hideBody={hideBody}
          credit={creditShown ? undefined : report.silhouette?.pathCredit}
        />
      )}
    </a>
  );
}

/** "Mascoma South · Enfield, NH" — or, on the lake's own tab, only what's finer than the lake. */
function placeLine(card: FeedCardView, hideBody: boolean): string | null {
  if (hideBody) return card.locationPrimary === card.bodyName ? null : card.locationPrimary;
  return card.locationSecondary !== null
    ? `${card.locationPrimary} · ${card.locationSecondary}`
    : card.locationPrimary;
}

function Byline({
  card,
  credit,
  compact,
}: {
  card: FeedCardView;
  /** The skate's device, when a watch recorded it (`silhouette.pathCredit`). */
  credit: string | undefined;
  compact?: boolean;
}) {
  return (
    <span className="flex min-w-0 items-center gap-(--space-2_5)">
      <Avatar
        name={card.author.displayName}
        size={compact ? 'sm' : 'md'}
        {...(card.author.profileImageUrl !== undefined ? { src: card.author.profileImageUrl } : {})}
      />
      <PersonName
        className={cn(
          'min-w-0 truncate font-medium',
          compact ? 'text-assist' : 'text-body',
          card.blocked ? 'text-fg3' : 'text-fg',
        )}
      >
        {card.author.displayName}
      </PersonName>
      <DeviceCredit credit={credit} className={compact ? 'text-assist' : 'text-body'} />
      {card.blocked && <Badge variant="outline">Blocked</Badge>}
    </span>
  );
}

function RowBody({
  card,
  credit,
  now,
  showAuthor,
  hideBody,
  title,
  excerpt,
  helpfulCount,
  commentCount,
  helpfulCountCapped,
  commentCountCapped,
}: {
  card: FeedCardView;
  credit: string | undefined;
  now: number;
  showAuthor: boolean;
  hideBody: boolean;
  title: string | undefined;
  excerpt: string | undefined;
  helpfulCount: number | undefined;
  commentCount: number | undefined;
  helpfulCountCapped: boolean;
  commentCountCapped: boolean;
}) {
  const place = placeLine(card, hideBody);
  const where = [
    place,
    card.durationLabel !== null ? `on the ice ${card.durationLabel}` : null,
  ].filter((part): part is string => part !== null);
  // A row without its author names the device itself (a profile's list); one with it, in the byline.
  const ownCredit = !showAuthor && (credit?.trim() ?? '') !== '';
  return (
    <>
      <span className="flex items-center gap-(--space-2_5)">
        {showAuthor ? (
          <Byline card={card} credit={credit} />
        ) : (
          <span className="flex min-w-0 items-center gap-(--space-1_5) font-medium text-fg">
            {card.isFavorite && <FavoriteStar />}
            <span className="truncate">{card.locationPrimary}</span>
          </span>
        )}
        <Corner words={`${whenLabel(card.skateEndTime, now)}${card.edited ? ' · edited' : ''}`} />
      </span>
      {(where.length > 0 || card.isHikeIn || ownCredit) && (
        <span className="flex items-center gap-(--space-2) text-assist text-fg2">
          {showAuthor && card.isFavorite && <FavoriteStar />}
          {/* One run of text, so a narrow list wraps it as words: the credit never squeezed. */}
          {(where.length > 0 || ownCredit) && (
            <span data-slot="report-where" className="min-w-0">
              {where.join(' · ')}
              {ownCredit && where.length > 0 && ' · '}
              {ownCredit && <DeviceCredit credit={credit} lead="recordedOn" />}
            </span>
          )}
          {card.isHikeIn && <HikeIn />}
        </span>
      )}
      {/* What they called it, and the badges under it (founder): the link's own name says the warnings first. */}
      {title !== undefined && (
        <span
          data-slot="report-title"
          className="line-clamp-2 text-body leading-body font-semibold wrap-anywhere text-fg [text-wrap:pretty]"
        >
          {title}
        </span>
      )}
      <ClaimBadges claims={card} />
      {excerpt !== undefined && excerpt !== '' && (
        <span className="line-clamp-3 text-body leading-body text-fg1 [text-wrap:pretty]">
          {excerpt}
        </span>
      )}
      <Chips values={card.chips.slice(0, MAX_CHIPS)} />
      <Thumbs urls={card.photoThumbUrls} className="h-12 w-16" />
      <Counts
        helpful={helpfulCount}
        comments={commentCount}
        helpfulCapped={helpfulCountCapped}
        commentsCapped={commentCountCapped}
      />
    </>
  );
}

function BlockBody({
  card,
  report,
  now,
  dayShown,
  showAuthor,
  hideBody,
  credit,
}: {
  card: FeedCardView;
  report: FeedCardData;
  now: number;
  dayShown: number | undefined;
  showAuthor: boolean;
  hideBody: boolean;
  /** The device to name, unless the post's head names it already. */
  credit: string | undefined;
}) {
  const secondary = hideBody ? null : card.locationSecondary;
  const howLong =
    card.durationLabel !== null
      ? `On the ice ${card.durationLabel}`
      : report.observedFrom === 'shore'
        ? 'Watched from shore'
        : null;
  // A look has the one time, whatever else an older report of one was given.
  const start = seenOffIce(report.observedFrom) ? undefined : report.skateStartTime;
  const { skateEndTime: end } = report;
  const when = skateWhen({ start, end }, now);
  // One that ran past midnight says its two days whatever the head says.
  const dayKnown = dayShown !== undefined && when.day === skateWhen({ end: dayShown }, now).day;
  const chips = card.chips.slice(0, MAX_CHIPS);
  const more = chips.length > 0 || card.thicknessSpread !== null || anyClaims(card);
  return (
    <>
      <span className="flex min-w-0 flex-col gap-(--space-2_5)">
        {/* The finer place drops under the lake's name before either is squeezed to a sliver. */}
        <span className="flex flex-wrap items-baseline gap-x-(--space-2) gap-y-(--space-1)">
          {card.isFavorite && <FavoriteStar />}
          <b className="font-semibold text-fg">{card.locationPrimary}</b>
          {secondary !== null && <span className="text-assist text-fg2">{secondary}</span>}
          {card.isHikeIn && (
            <span className="ml-auto self-center">
              <HikeIn />
            </span>
          )}
        </span>
        {showAuthor ? (
          <span className="flex items-center gap-(--space-2) text-assist text-fg2 max-xl:flex-col max-xl:items-start max-xl:gap-(--space-1_5)">
            <Byline card={card} credit={credit} compact />
            {card.durationLabel !== null && (
              <span className="max-xl:first-letter:uppercase">
                <span className="max-xl:hidden">· </span>on the ice {card.durationLabel}
              </span>
            )}
          </span>
        ) : (
          // One run of text, as the row's place line: a narrow column wraps it, never clips it.
          <span data-slot="report-time-on-ice" className="text-assist text-fg2">
            {howLong}
            {howLong !== null && (credit?.trim() ?? '') !== '' && ' · '}
            <DeviceCredit credit={credit} lead="recordedOn" />
          </span>
        )}
      </span>
      <span
        className={cn(
          'flex w-[6.5rem] flex-col items-center gap-(--space-1_5)',
          more && 'md:row-span-2',
        )}
      >
        {report.silhouette !== undefined && (
          <BodySilhouette data={report.silhouette} size={64} className="max-md:size-12" />
        )}
        <span
          data-slot="report-when"
          className="flex flex-col items-center gap-(--space-1) text-center font-(family-name:--family-mono) text-[0.65625rem] font-medium whitespace-nowrap text-fg3"
        >
          {!dayKnown && <Range words={when.day} className="text-fg2" />}
          <Range words={when.hours} />
        </span>
      </span>
      {more && (
        <span
          data-slot="report-claims"
          className="flex min-w-0 flex-col gap-(--space-2_5) max-md:col-span-2 md:col-start-1 md:row-start-2"
        >
          <ClaimBadges claims={card} />
          {card.thicknessSpread !== null && (
            <span data-slot="report-thickness-spread" className="text-assist leading-body text-fg1">
              {card.thicknessSpread}
            </span>
          )}
          <Chips values={chips} />
        </span>
      )}
    </>
  );
}

/**
 * When, across from a name. Beside a long one it takes a second line, between its parts, so an old
 * date's year is never read at the cost of whose report it is.
 */
export function Corner({ words }: { words: string }) {
  return (
    <span
      data-slot="report-corner"
      className="ml-auto shrink-[99999] text-right font-(family-name:--family-mono) text-[0.71875rem] font-medium text-fg2"
    >
      {words.replaceAll(' ', '\u00a0').replaceAll('\u00a0·', ' ·')}
    </span>
  );
}

/** Hours across noon, or two days, are too wide for one line: they break after the dash. */
function Range({ words, className }: { words: string; className?: string }) {
  return (
    <span className={cn('whitespace-normal', className)}>
      {words.split(/(?<=–)/).map((part) => (
        <span key={part} className="inline-block whitespace-nowrap">
          {part}
        </span>
      ))}
    </span>
  );
}

/** A card shows at most this many chips; the open report has them all. */
const MAX_CHIPS = 4;

function FavoriteStar() {
  return (
    <span role="img" aria-label="Favorite" className="flex shrink-0 text-star">
      <FontAwesomeIcon icon={faStar} aria-hidden="true" className="h-3" />
    </span>
  );
}

/** The easiest approach is a walk (D87): said beside the drive time, never folded into it. */
function HikeIn() {
  return (
    <Badge variant="outline" tone="warn">
      Hike-in
    </Badge>
  );
}

/** A row's photos, as a hint of what's in it: the row is one link, and its report opens them. */
function Thumbs({ urls, className }: { urls: readonly string[]; className?: string }) {
  if (urls.length === 0) return null;
  return (
    <span data-slot="report-thumbs" className="flex gap-(--space-1_5) overflow-hidden">
      {urls.map((url) => (
        <img
          key={url}
          src={url}
          alt=""
          className={cn(
            'shrink-0 border border-solid border-line bg-raise object-cover',
            className,
          )}
        />
      ))}
    </span>
  );
}

/**
 * "6 helpful · 2 comments" — a public signal about the report, never about the ice. A capped count
 * is a floor ("20+ helpful"), never shown as if it were the whole tally.
 */
export function Counts({
  helpful,
  comments,
  helpfulCapped = false,
  commentsCapped = false,
}: {
  helpful?: number | undefined;
  comments?: number | undefined;
  helpfulCapped?: boolean;
  commentsCapped?: boolean;
}) {
  if (helpful === undefined && comments === undefined) return null;
  return (
    <span
      data-slot="report-counts"
      className="flex items-center gap-(--space-3_5) text-[0.78125rem] text-fg3"
    >
      {helpful !== undefined && (
        <span className="flex items-center gap-(--space-1_5)">
          <FontAwesomeIcon icon={faThumbsUp} aria-hidden="true" className="h-3" />
          {helpful}
          {helpfulCapped ? '+' : ''} helpful
        </span>
      )}
      {comments !== undefined && (
        <span className="flex items-center gap-(--space-1_5)">
          <FontAwesomeIcon icon={faComment} aria-hidden="true" className="h-3" />
          {comments}
          {commentsCapped ? '+' : ''} {comments === 1 && !commentsCapped ? 'comment' : 'comments'}
        </span>
      )}
    </span>
  );
}
