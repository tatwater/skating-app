import {
  buildPostCardView,
  POST_NOT_LOADED_WORDS,
  POST_TRY_AGAIN,
  type PostCardData,
  waterBodyDisplayName,
} from '@skating/core';
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { useUnits } from '@/lib/units';

import { cn } from '@/lib/utils';
import { Avatar } from '../../kit/avatar';
import { Badge } from '../../kit/badge';
import { Button } from '../../kit/button';
import { PersonName } from '../../PersonName';
import { isPlainLeftClick, navLinkProps } from '../chrome';
import { DeviceCredit } from '../credit/DeviceCredit';
import { panelTriggerProps } from '../panels/panelNavigation';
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
  /** Ask again for a post that came without its reports (D705), and whether that's under way. */
  onTryAgain?: ((postId: string) => void) | undefined;
  retrying?: boolean;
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
  onTryAgain,
  retrying = false,
}: FeedCardProps) {
  const view = buildPostCardView(post, now, useUnits());
  const [expanded, setExpanded] = useState(false);
  const sequence = post.reports.length > 1;
  // The title and the words open the post's first report, the one its first block opens.
  const opensId = post.reports[0]?.reportId ?? post.notLoaded?.reportId;
  const open = () => opensId !== undefined && onOpenReport(opensId);
  const titleLink =
    view.title !== null && opensId !== undefined ? navLinkProps(reportHref(opensId), open) : null;
  const firstId = useId();
  const words = useWordsPress(open);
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
              {titleLink !== null ? (
                // It says what the report's own link says, warnings first, after the title; that one then
                // isn't a second stop for a keyboard.
                <a
                  {...titleLink}
                  aria-describedby={firstId}
                  data-slot="post-title-link"
                  className="text-inherit no-underline outline-none hover:underline focus-visible:shadow-focus"
                >
                  {view.title}
                </a>
              ) : (
                view.title
              )}
            </h3>
          )}
          {view.body !== null && (
            <div className="flex flex-col items-start gap-(--space-1)">
              {/* A bigger place to press for the title, and no stop of its own for a keyboard or a screen reader. */}
              <p
                {...words}
                data-slot="post-words"
                className={cn(
                  'm-0 cursor-pointer text-body leading-[1.55] whitespace-pre-line text-fg1 [text-wrap:pretty]',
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
          id={firstId}
          linkedAbove={titleLink !== null}
          onTryAgain={onTryAgain && (() => onTryAgain(post.postId))}
          retrying={retrying}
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
                {...(i === 0 ? { id: firstId, linkedAbove: titleLink !== null } : {})}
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

/** How long a click of a mouse on the words waits, to be told from the first of a double click. */
const DOUBLE_CLICK_MS = 300;

/**
 * A press on a post's words opens its report, and choosing some of them doesn't: not a drag, not the click
 * that lets go of what was chosen, and not a double click, which a lone click with a mouse therefore waits out.
 */
function useWordsPress(open: () => void) {
  const chosen = useRef(false);
  // Off the press, since not every browser says it of a click.
  const byMouse = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const anyChosen = () => window.getSelection()?.isCollapsed === false;
  return {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      byMouse.current = event.pointerType === 'mouse';
      chosen.current = anyChosen();
    },
    onClick: (event: ReactMouseEvent<HTMLElement>) => {
      clearTimeout(timer.current);
      const letGo = chosen.current;
      chosen.current = false;
      const mouse = byMouse.current;
      byMouse.current = false;
      if (!isPlainLeftClick(event) || event.detail > 1 || letGo || anyChosen()) return;
      if (mouse) timer.current = setTimeout(open, DOUBLE_CLICK_MS);
      else open();
    },
  };
}

/** In place of a post's lakes, where they couldn't be loaded even on their own (D705): which, and the ways to read it. */
function NotLoaded({
  notLoaded: { reportId, bodyName, others },
  href,
  onOpen,
  id,
  linkedAbove,
  onTryAgain,
  retrying,
}: {
  notLoaded: NonNullable<PostCardData['notLoaded']>;
  href: string;
  onOpen: (reportId: string) => void;
  id: string;
  linkedAbove: boolean;
  onTryAgain: (() => void) | undefined;
  retrying: boolean;
}) {
  const link = navLinkProps(href, () => onOpen(reportId));
  return (
    <div
      data-slot="post-not-loaded"
      className="flex flex-col items-start gap-(--space-2_5) border border-solid border-line bg-panel px-(--space-4) py-(--space-3_5) hover:border-line2 max-md:-mx-(--space-2) max-md:px-(--space-3) max-md:py-(--space-3)"
    >
      <a
        id={id}
        href={link.href}
        onClick={link.onClick}
        data-attr="report-card"
        {...panelTriggerProps('report', reportId)}
        {...(linkedAbove ? { tabIndex: -1 } : {})}
        className="flex flex-col gap-(--space-1_5) self-stretch text-inherit no-underline outline-none focus-visible:shadow-focus"
      >
        <span className="text-body font-semibold text-fg">
          {waterBodyDisplayName(bodyName)}
          {others && ' and others'}
        </span>
        <span className="text-assist leading-body text-fg1 [text-wrap:pretty]">
          {POST_NOT_LOADED_WORDS}
        </span>
      </a>
      {onTryAgain && (
        <Button size="xs" data-attr="post-try-again" loading={retrying} onClick={onTryAgain}>
          {POST_TRY_AGAIN}
        </Button>
      )}
    </div>
  );
}
