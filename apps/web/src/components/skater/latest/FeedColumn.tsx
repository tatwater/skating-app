import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faMap } from '@fortawesome/sharp-light-svg-icons';
import {
  type BodyResultData,
  DRIVE_TIME_NO_HOME,
  type FeedSection,
  type FilterGroup,
  formatSeason,
  type LatestGroup,
  LOAD_MORE,
  LOAD_MORE_NONE,
  NOT_LOADED_HEADING,
  type PostCardData,
  reportsIn,
  seasonOf,
  thresholdLabel,
  warningsInGroups,
} from '@skating/core';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { useUnits } from '@/lib/units';

import { Button } from '../../kit/button';
import { ListEnd } from '../../kit/list-end';
import { Section } from '../../kit/section-slug';
import { Skeleton } from '../../kit/skeleton';
import { FeedCard } from '../cards/FeedCard';
import { panelTriggerKey } from '../panels/panelNavigation';
import { type FeedState, type LatestRow, RECENT_COLD } from './latestModel';
import { WeatherMatchCard } from './WeatherMatchCard';

/**
 * Latest's center column (boards 4.1, 4.2, 4.9–4.13, 4.15, 4.18): the feed, its recency sections,
 * the matched lakes among the posts, Load more, and — when there's nothing to draw — the empty
 * state that says which of the old page's reasons it is, with the one or two ways out. Props only.
 */
export interface FeedColumnProps {
  state: FeedState;
  sections: readonly FeedSection<LatestRow>[];
  /** In place of the sections, under a filter a report can leave unanswered (D675). */
  groups?: readonly LatestGroup[] | undefined;
  /** A group's own foot: what waits there, or the next page for it. */
  onMoreInGroup?: (key: FilterGroup) => void;
  /** The group that last asked for a page. */
  loadingGroup?: FilterGroup | undefined;
  /** In groups, the posts that came without their reports (D705), which are in none: after the last. */
  notLoaded?: readonly PostCardData[];
  onTryAgain?: (postId: string) => void;
  /** The post being asked for again. */
  retryingIds?: readonly string[] | undefined;
  /** What the list leaves out or couldn't load, said at the top (D676, D705). */
  leftOut?: string | null;
  /** A drive time is picked with no home set: what that does here, and the way to setting one (D677). */
  noHome?: { line: string; onSet: () => void } | undefined;
  /** There's nowhere to measure a drive time from, picked or not: narrowing it would show nobody more. */
  homeUnset?: boolean;
  now: number;
  /** Over the feed: the search's result line, or whose reports these are. */
  header?: ReactNode;
  /** The pages' (`usePagesThatFit`). */
  canLoadMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  /** The list or the group whose last page had nothing for it: its button says so. */
  noneFor?: FilterGroup | 'list' | undefined;
  /** Every page is in. */
  exhausted: boolean;
  /** The matched lakes are a bounded list; when it was cut, how many it holds. */
  bodiesShown: number | null;
  /** 4.10: lakes with a recent run of cold nights, when nothing's been reported. */
  recentCold: readonly BodyResultData[] | undefined;
  /** The posts as served, for the past-season notice (D63). */
  firstPostEnd: number | null;
  reportHref: (reportId: string) => string;
  onOpenReport: (reportId: string) => void;
  selectedReportId?: string | undefined;
  onOpenLake: (waterBodyId: string, focusSubAreaId: string | null) => void;
  onClearFilters: () => void;
  onWeatherOff: () => void;
  onOpenMap: () => void;
  onClearSearch: () => void;
  onClearSkater: () => void;
}

export function FeedColumn(props: FeedColumnProps) {
  const { state, header, noHome, leftOut } = props;
  return (
    <div data-slot="latest-feed" className="flex flex-col gap-(--space-8)">
      {header}
      {noHome && <NoHomeNotice {...noHome} />}
      {/* The groups say it themselves, with what the later ones warn of. */}
      {leftOut && state !== 'loading' && !(state === 'feed' && props.groups) && (
        <TopBox leftOut={leftOut} />
      )}
      {/* The button's own new words aren't read out to whoever is on it. */}
      <p role="status" className="sr-only">
        {props.noneFor !== undefined && 'No more found.'}
      </p>
      {state === 'loading' ? (
        <FeedLoading />
      ) : state === 'feed' ? (
        <Feed {...props} />
      ) : (
        <FeedEmpty {...props} />
      )}
    </div>
  );
}

/** 4.15: the first page loading — a section's slug and three cards, the sizes of what comes. */
function FeedLoading() {
  return (
    <div data-slot="latest-loading" aria-busy="true" className="flex flex-col gap-(--space-3)">
      <span className="sr-only">Loading reports</span>
      <Skeleton className="h-[1.125rem] w-[5.625rem]" />
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-28 w-full" />
    </div>
  );
}

function Feed(props: FeedColumnProps) {
  const { sections, groups, now, canLoadMore, loadingMore, onLoadMore, exhausted } = props;
  const { bodiesShown, firstPostEnd, homeUnset = false, noneFor } = props;
  const lastSection = sections.length - 1;
  return (
    <>
      <PastSeasonNotice firstPostEnd={firstPostEnd} now={now} />
      {groups && <Groups {...props} groups={groups} />}
      {sections.map((section, s) => (
        <Section key={section.key} title={section.label} className="gap-(--space-8)">
          <Rows {...props} rows={section.items} endsList={s === lastSection} />
        </Section>
      ))}
      <div className="flex flex-col items-center gap-(--space-3_5) empty:hidden">
        {bodiesShown !== null && (
          <p className="m-0 text-assist text-fg3">
            Showing the {bodiesShown} most recently matched lakes.
            {!homeUnset && ' Narrow the drive time to see others.'}
          </p>
        )}
        {groups ? null : loadingMore ? (
          <Skeleton className="h-28 w-full" />
        ) : canLoadMore ? (
          <Button className="min-w-[13.75rem]" data-attr="latest-load-more" onClick={onLoadMore}>
            {noneFor === 'list' ? LOAD_MORE_NONE : LOAD_MORE}
          </Button>
        ) : null}
      </div>
      {exhausted && !groups?.some((g) => g.held.length > 0) && <ListEnd>That’s everything</ListEnd>}
    </>
  );
}

function Rows({
  rows,
  endsList,
  now,
  reportHref,
  onOpenReport,
  selectedReportId,
  onOpenLake,
  onTryAgain,
  retryingIds = [],
}: Pick<
  FeedColumnProps,
  | 'now'
  | 'reportHref'
  | 'onOpenReport'
  | 'selectedReportId'
  | 'onOpenLake'
  | 'onTryAgain'
  | 'retryingIds'
> & {
  rows: readonly LatestRow[];
  /** Nothing is listed after these: the last one carries no rule. */
  endsList: boolean;
}) {
  return rows.map((row, i) =>
    row.kind === 'report' ? (
      <FeedCard
        key={row.data.postId}
        post={row.data as PostCardData}
        now={now}
        reportHref={reportHref}
        onOpenReport={onOpenReport}
        selectedReportId={selectedReportId}
        last={endsList && i === rows.length - 1}
        onTryAgain={onTryAgain}
        retrying={retryingIds.includes(row.data.postId)}
      />
    ) : (
      <WeatherMatchCard
        key={`body:${row.data.waterBodyId}`}
        data={row.data}
        now={now}
        onOpen={onOpenLake}
      />
    ),
  );
}

/**
 * The list under a filter some reports leave unanswered (D675): a heading for each group, always there, so
 * none appears over what was read, and each with its own way to more at its foot. What the later ones
 * warn of is said over the first, since a warning there is lower than its day would have put it.
 */
function Groups({
  groups,
  ...props
}: FeedColumnProps & { groups: readonly LatestGroup[] }): ReactNode {
  const { canLoadMore, loadingMore, onMoreInGroup, loadingGroup, leftOut = null, noneFor } = props;
  const { notLoaded = [] } = props;
  const list = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLSpanElement>(null);
  const said = useFromTheTop(top, { warned: warningsInGroups(groups), leftOut });
  const { warned } = said;
  const showFirst = (reportId: string) => {
    const waiting = groups.find((g) => reportsIn(g.held).some((r) => r.reportId === reportId));
    const at =
      waiting === undefined
        ? `[data-panel-trigger="${CSS.escape(panelTriggerKey('report', reportId))}"]`
        : `[data-group="${waiting.key}"]`;
    const target = list.current?.querySelector<HTMLElement>(at);
    if (target) showPost(target);
    target?.focus({ preventScroll: true });
  };
  return (
    <div ref={list} data-slot="latest-groups" className="relative flex flex-col gap-(--space-10)">
      <span ref={top} aria-hidden="true" className="absolute top-0 size-px" />
      {(warned || said.leftOut) && (
        <TopBox leftOut={said.leftOut}>
          {warned && (
            <div className="flex items-center gap-(--space-3)">
              <p className="m-0 min-w-0 text-assist leading-body text-fg [text-wrap:pretty]">
                {warned.line}
              </p>
              <Button
                size="xs"
                className="ml-auto shrink-0"
                data-attr="latest-show-warned"
                onClick={() => showFirst(warned.firstReportId)}
              >
                {warned.count === 1 ? 'Show it' : 'Show the first'}
              </Button>
            </div>
          )}
        </TopBox>
      )}
      {groups.map(({ key, label, rows, held }, g) => {
        const loading = loadingMore && loadingGroup === key;
        return (
          <Section key={key} title={label} wraps className="gap-(--space-8)">
            <Rows
              {...props}
              rows={rows}
              endsList={g === groups.length - 1 && notLoaded.length === 0}
            />
            {rows.length === 0 && (
              <p data-slot="latest-group-empty" className="m-0 text-assist text-fg2">
                {canLoadMore || loadingMore || held.length > 0
                  ? 'None in the reports loaded so far.'
                  : 'None.'}
              </p>
            )}
            {held.length > 0 || canLoadMore || loadingMore ? (
              <Button
                className="min-w-[13.75rem] self-center"
                data-attr="latest-load-more"
                data-group={key}
                loading={loading}
                // Another group's page is on its way: a press here would stop that one short of it.
                disabled={loadingMore && !loading}
                onClick={() => onMoreInGroup?.(key)}
              >
                {held.length > 0
                  ? `Show ${held.length} more`
                  : noneFor === key
                    ? LOAD_MORE_NONE
                    : LOAD_MORE}
                <span className="sr-only">: {label}</span>
              </Button>
            ) : (
              // As tall as the button it was: another group's last page takes them all away at once,
              // over whoever is reading further down.
              loadingGroup !== undefined && (
                <p
                  data-slot="latest-group-end"
                  className="m-0 flex h-btn items-center self-center text-assist text-fg3"
                >
                  {rows.length > 0 && 'That’s all of these'}
                </p>
              )
            )}
          </Section>
        );
      })}
      {notLoaded.length > 0 && (
        <Section title={NOT_LOADED_HEADING} wraps className="gap-(--space-8)">
          <Rows {...props} rows={notLoaded.map((data) => ({ kind: 'report', data }))} endsList />
        </Section>
      )}
    </div>
  );
}

/**
 * Brings a report into view with the whole post it's in, whose it is at its head: one taller than the view
 * starts at its top, clear of what sticks there. Down a long post the report itself is what's shown.
 */
function showPost(report: HTMLElement): void {
  const post = report.closest<HTMLElement>('[data-slot="feed-card"]');
  const view = report.closest('[data-slot="skater-page"]');
  if (post === null || view === null) {
    report.scrollIntoView({ block: 'center' });
    return;
  }
  const bar = Number.parseFloat(getComputedStyle(view).scrollPaddingTop) || 0;
  const fits = post.offsetHeight <= view.clientHeight - bar;
  post.scrollIntoView({ block: fits ? 'center' : 'start' });
  const { top, height } = report.getBoundingClientRect();
  if (top + height / 2 > view.getBoundingClientRect().bottom)
    report.scrollIntoView({ block: 'center' });
}

/** What a reader of the first reports should know of the rest: the warnings further down, and what isn't there. */
function TopBox({ leftOut, children }: { leftOut: string | null; children?: ReactNode }) {
  return (
    <div
      data-slot="latest-top-box"
      className="flex flex-col gap-(--space-2) bg-raise px-(--space-4) py-(--space-3)"
    >
      {children}
      {leftOut && (
        <p className="m-0 text-assist leading-body text-fg [text-wrap:pretty]">{leftOut}</p>
      )}
    </div>
  );
}

/**
 * What's said at the top of the list, as it was when the top was last in view. A line that came or grew
 * while somebody was reading further down would push what they're on, where the browser doesn't hold the
 * page's place itself (Safari, and Chrome beside columns that stay put).
 */
function useFromTheTop<T>(top: RefObject<HTMLElement | null>, live: T): T {
  const [kept, setKept] = useState<{ said: T } | null>(null);
  const now = useRef(live);
  useEffect(() => {
    now.current = live;
  });
  useEffect(() => {
    if (top.current === null || typeof IntersectionObserver === 'undefined') return;
    const seen = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      // Gone off the top, and not still to come from under the view.
      const past =
        entry !== undefined &&
        !entry.isIntersecting &&
        entry.boundingClientRect.top < window.innerHeight / 2;
      setKept(past ? { said: now.current } : null);
    });
    seen.observe(top.current);
    return () => seen.disconnect();
  }, [top]);
  return kept === null ? live : kept.said;
}

/** A drive time is picked, and there's nowhere to measure it from: nothing is left out until there is. */
function NoHomeNotice({ line, onSet }: { line: string; onSet: () => void }) {
  return (
    <div
      data-slot="latest-no-home"
      className="flex flex-wrap items-center gap-(--space-3) bg-raise px-(--space-4) py-(--space-3_5)"
    >
      <p className="m-0 min-w-[14rem] flex-1 text-assist leading-body text-fg1 [text-wrap:pretty]">
        <b className="font-semibold text-fg">{DRIVE_TIME_NO_HOME.lead}</b> {line}
      </p>
      <Button size="xs" data-attr="latest-set-home" onClick={onSet}>
        {DRIVE_TIME_NO_HOME.action}
      </Button>
    </div>
  );
}

/**
 * D63's labeled fallback: before a season's first report, the server serves the last season that
 * had any, and the page says so instead of passing February off as today.
 */
function PastSeasonNotice({ firstPostEnd, now }: { firstPostEnd: number | null; now: number }) {
  if (firstPostEnd === null) return null;
  const season = seasonOf(firstPostEnd);
  if (season === seasonOf(now)) return null;
  return (
    <div
      data-slot="past-season"
      className="flex flex-col gap-(--space-2) bg-raise px-(--space-4) py-(--space-3_5)"
    >
      <b className="font-semibold text-fg">From the {formatSeason(season)} season</b>
      <p className="m-0 text-assist leading-body text-fg1 [text-wrap:pretty]">
        Nothing has been reported yet this season, so this is the last one anybody skated. Open a
        lake to see what it looked like, or post the first report of the winter.
      </p>
    </div>
  );
}

/** The empty states, each in the old page's words, on its board. */
function FeedEmpty({
  state,
  canLoadMore,
  loadingMore,
  onLoadMore,
  noneFor,
  recentCold,
  now,
  onOpenLake,
  onClearFilters,
  onWeatherOff,
  onOpenMap,
  onClearSearch,
  onClearSkater,
}: FeedColumnProps) {
  const units = useUnits();
  const loadMore =
    canLoadMore || loadingMore ? (
      <Button data-attr="latest-load-more" loading={loadingMore} onClick={onLoadMore}>
        {noneFor === 'list' ? LOAD_MORE_NONE : LOAD_MORE}
      </Button>
    ) : null;
  const clearAll = (
    <Button data-attr="latest-empty-clear" onClick={onClearFilters}>
      Clear all filters
    </Button>
  );
  const weatherOff = (
    <Button data-attr="latest-empty-weather-off" onClick={onWeatherOff}>
      Turn off the weather filter
    </Button>
  );

  switch (state) {
    case 'skater-unavailable':
      return (
        <EmptyPlate
          line="This skater’s reports aren’t available here. Their profile may be private, or the link may be old."
          actions={
            <Button data-attr="latest-skater-clear" onClick={onClearSkater}>
              Show everyone’s reports
            </Button>
          }
        />
      );
    case 'search-empty':
      return (
        <EmptyPlate
          line="No reports mention that. Try fewer words, or check the filters."
          actions={
            <Button data-attr="latest-search-clear-empty" onClick={onClearSearch}>
              Clear search
            </Button>
          }
        />
      );
    case 'search-on-page':
      return (
        <EmptyPlate
          line="No matching reports on this page of the search. Load more to keep looking further back."
          actions={
            <>
              {loadMore}
              <Button data-attr="latest-search-clear-empty" onClick={onClearSearch}>
                Clear search
              </Button>
            </>
          }
        />
      );
    case 'no-weather-data':
      return (
        <EmptyPlate
          line="No weather data yet this season, so the weather filter cannot match any lake. It fills in once the region freezes."
          actions={weatherOff}
        />
      );
    case 'no-lake-match':
      return (
        <EmptyPlate
          line="No lake matches that weather yet, and no matching reports on this page."
          actions={
            <>
              {loadMore}
              {weatherOff}
            </>
          }
        />
      );
    case 'nothing-on-page':
      return (
        <EmptyPlate
          line="No matching reports on this page. Load more to keep looking further back."
          actions={
            <>
              {loadMore}
              {clearAll}
            </>
          }
        />
      );
    case 'nothing-matches':
      return <EmptyPlate line="No reports this season match these filters." actions={clearAll} />;
    default: {
      const cold = recentCold ?? [];
      const none = recentCold !== undefined && cold.length === 0;
      return (
        <>
          <EmptyPlate
            line={
              none
                ? 'No reports yet, and no lake has had a run of cold nights this season. Reports show up here, newest first, as skaters post them with New report.'
                : 'No reports yet. They show up here, newest first, as skaters post them with New report.'
            }
            actions={
              <Button data-attr="latest-open-map" onClick={onOpenMap}>
                <FontAwesomeIcon icon={faMap} aria-hidden="true" className="h-3" />
                Open the map
              </Button>
            }
          />
          {cold.length > 0 && (
            <Section
              title="Recent cold weather"
              end={
                <span className="font-(family-name:--family-mono) text-[0.75rem] text-fg2">
                  {RECENT_COLD.minNights} nights below{' '}
                  {thresholdLabel(RECENT_COLD.thresholdF, units)}
                </span>
              }
            >
              {cold.map((lake) => (
                <WeatherMatchCard
                  key={lake.waterBodyId}
                  data={lake}
                  now={now}
                  onOpen={onOpenLake}
                />
              ))}
            </Section>
          )}
        </>
      );
    }
  }
}

/** An empty feed's plate: the page's kicker, the sentence, the ways out. Square — it's a plate. */
function EmptyPlate({ line, actions }: { line: string; actions: ReactNode }) {
  return (
    <div
      data-slot="latest-empty"
      className="flex flex-col gap-(--space-3_5) border border-solid border-line2 px-(--space-7) py-(--space-6)"
    >
      <span className="text-kick leading-none font-medium tracking-head text-fg3 uppercase">
        Latest
      </span>
      <p className="m-0 text-body leading-body text-fg [text-wrap:pretty]">{line}</p>
      <div className="flex flex-wrap gap-(--space-2)">{actions}</div>
    </div>
  );
}
