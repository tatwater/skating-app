import {
  buildPostCardView,
  POST_NOT_LOADED_WORDS,
  type PostCardData,
  waterBodyDisplayName,
} from '@skating/core';
import { useState } from 'react';
import { useUnits } from '@/lib/units';

import { cn } from '@/lib/utils';
import { Avatar } from '../../kit/avatar';
import { Badge } from '../../kit/badge';
import { Button } from '../../kit/button';
import { PersonName } from '../../PersonName';
import { navLinkProps } from '../chrome';
import { DeviceCredit } from '../credit/DeviceCredit';
import { clockLabel, dayLabel, whenLabel } from '../panels/panelTime';
import { PostThumbs } from './PostPhotos';
import { Corner, Counts, ReportCard } from './ReportCard';

/**
 * One post (boards 4.1, 6.1; A10 / D186): the author's words over the lakes they skated, each lake a
 * `ReportCard` block. A post over two or more lakes draws its itinerary down the left, in the order
 * the author skated it. A legacy post — one report, no words — is just its report, with the byline.
 *
 * Props only, like `ReportCard`: the caller says where each report goes and what a click does.
 */
export interface FeedCardProps {
  post: PostCardData;
  now: number;
  /** Each report's link: `/report/<id>`, or `/latest?report=<id>` on Latest. */
  reportHref: (reportId: string) => string;
  onOpenReport: (reportId: string) => void;
  /**
   * `author`: Latest — the face, the name and the time. `date`: the profile, where whose it is is the
   * page — the day as a kicker instead.
   */
  head?: 'author' | 'date';
  /** The post's public counts, when the list carries them. */
  helpfulCount?: number;
  commentCount?: number;
  /** The report open beside the feed (Latest's center column). */
  selectedReportId?: string;
  /** The last post of a list carries no rule under it. */
  last?: boolean;
}

/** Past this, the body folds behind "Read more". */
const FOLD_CHARS = 240;
const FOLD_LINES = 4;

export function FeedCard({
  post,
  now,
  reportHref,
  onOpenReport,
  head = 'author',
  helpfulCount,
  commentCount,
  selectedReportId,
  last = false,
}: FeedCardProps) {
  const view = buildPostCardView(post, now, useUnits());
  const [expanded, setExpanded] = useState(false);
  const sequence = post.reports.length > 1;
  const long =
    view.body !== null &&
    (view.body.length > FOLD_CHARS || view.body.split('\n').length > FOLD_LINES);

  return (
    <article
      data-slot="feed-card"
      className={cn(
        // Names and words: never autocaptured (D240).
        'ph-no-capture flex flex-col gap-(--space-3) border-0 border-b border-dotted border-line2 pb-[1.625rem]',
        last && 'border-b-0',
      )}
    >
      {view.hasHeader && (
        <>
          <header className="flex items-center gap-(--space-2_5)">
            {head === 'author' ? (
              <span className="flex min-w-0 items-center gap-(--space-2_5)">
                <Avatar
                  name={view.author.displayName}
                  {...(view.author.profileImageUrl !== undefined
                    ? { src: view.author.profileImageUrl }
                    : {})}
                />
                <PersonName
                  className={cn(
                    'min-w-0 truncate font-medium',
                    view.blocked ? 'text-fg3' : 'text-fg',
                  )}
                >
                  {view.author.displayName}
                </PersonName>
                {/* The post's byline names its first report's device; each block after it names its own. */}
                <DeviceCredit credit={post.reports[0]?.silhouette?.pathCredit} />
                {view.blocked && <Badge variant="outline">Blocked</Badge>}
              </span>
            ) : (
              <span className="text-kick leading-none font-medium tracking-label text-fg3 uppercase">
                {dayLabel(post.latestSkateEndTime, now)}
              </span>
            )}
            <Corner
              words={`${
                head === 'author'
                  ? whenLabel(post.latestSkateEndTime, now)
                  : clockLabel(post.latestSkateEndTime)
              }${view.edited ? ' · edited' : ''}`}
            />
          </header>
          {view.title !== null && (
            <h3 className="m-0 text-[1.1875rem] leading-[1.25] font-semibold text-fg">
              {view.title}
            </h3>
          )}
          {view.body !== null && (
            <div className="flex flex-col items-start gap-(--space-1)">
              <p
                className={cn(
                  'm-0 text-body leading-[1.55] whitespace-pre-line text-fg1 [text-wrap:pretty]',
                  !expanded && 'line-clamp-4',
                )}
              >
                {view.body}
              </p>
              {long && (
                <Button
                  size="xs"
                  variant="bare"
                  aria-expanded={expanded}
                  onClick={() => setExpanded((e) => !e)}
                >
                  {expanded ? 'Show less' : 'Read more'}
                </Button>
              )}
            </div>
          )}
        </>
      )}
      {post.notLoaded !== undefined && (
        <NotLoaded
          notLoaded={post.notLoaded}
          href={reportHref(post.notLoaded.reportId)}
          onOpen={onOpenReport}
        />
      )}
      {post.reports.length > 0 && (
        <ol
          className={cn(
            // On a phone a card runs out past the words above it, near the screen's edge, so what's in it starts
            // about where a lake's page starts its own.
            'm-0 flex list-none flex-col gap-(--space-2_5) p-0 max-md:-mx-(--space-2)',
            sequence &&
              'relative pl-[1.125rem] before:absolute before:top-2 before:bottom-2 before:left-1 before:w-px before:bg-line2 max-md:pl-(--space-3_5)',
          )}
        >
          {post.reports.map((report, i) => (
            <li
              key={report.reportId}
              className={cn(
                'relative',
                sequence &&
                  'before:absolute before:top-5 before:-left-[1.125rem] before:size-[0.5625rem] before:bg-fg2 max-md:before:-left-(--space-3_5)',
              )}
            >
              <ReportCard
                report={report}
                now={now}
                variant="block"
                showAuthor={!view.hasHeader}
                {...(view.hasHeader ? { dayShown: post.latestSkateEndTime } : {})}
                creditShown={view.hasHeader && head === 'author' && i === 0}
                href={reportHref(report.reportId)}
                onOpen={() => onOpenReport(report.reportId)}
                selected={selectedReportId === report.reportId}
              />
            </li>
          ))}
        </ol>
      )}
      {view.omittedLabel !== null && (
        <p className="m-0 text-[0.75rem] text-fg3">{view.omittedLabel}</p>
      )}
      {view.elsewhereLabel !== null && (
        <p className="m-0 text-[0.75rem] text-fg3">{view.elsewhereLabel}</p>
      )}
      <PostThumbs post={post} />
      <Counts helpful={helpfulCount} comments={commentCount} />
    </article>
  );
}

/** In place of a post's lakes, where they couldn't be loaded even on their own (D705): which, and the way to read it. */
function NotLoaded({
  notLoaded: { reportId, bodyName, others },
  href,
  onOpen,
}: {
  notLoaded: NonNullable<PostCardData['notLoaded']>;
  href: string;
  onOpen: (reportId: string) => void;
}) {
  const link = navLinkProps(href, () => onOpen(reportId));
  return (
    <a
      href={link.href}
      onClick={link.onClick}
      data-slot="post-not-loaded"
      data-attr="report-card"
      className="flex flex-col gap-(--space-1_5) border border-solid border-line bg-panel px-(--space-4) py-(--space-3_5) text-inherit no-underline outline-none hover:border-line2 focus-visible:shadow-focus max-md:-mx-(--space-2) max-md:px-(--space-3) max-md:py-(--space-3)"
    >
      <span className="text-body font-semibold text-fg">
        {waterBodyDisplayName(bodyName)}
        {others && ' and others'}
      </span>
      <span className="text-assist leading-body text-fg1 [text-wrap:pretty]">
        {POST_NOT_LOADED_WORDS}
      </span>
    </a>
  );
}
