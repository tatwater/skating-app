import {
  DRIVE_TIME_NO_HOME,
  type FeedCardData,
  type FeedFilters,
  type FilterGroup,
  type GroupStops,
  latestFeedGroups,
  leftOutLine,
  openGroup,
  type PostCardData,
} from '@skating/core';
import { type ReactNode, useState } from 'react';

import { Button } from '../../kit/button';
import { PanelDrawer } from '../panels/PanelDrawer';
import { BOARD_NOW, CARD_PAT, POST_ANA, REPORT_PAT } from '../panels/panelFixtures';
import { ReportPanelView } from '../panels/ReportPanelView';
import { StoryRouter } from '../panels/storyRouter';
import { SkaterFrame } from '../SkaterFrame';
import { FeedColumn, type FeedColumnProps } from './FeedColumn';
import { ChangeHomeLabel, FilterColumn } from './FilterColumn';
import { LatestFrame } from './LatestFrame';
import { MATCH as MATCH_NOW } from './latestFixtures';
import { type FeedState, groupWanted, latestSections, searchSummary } from './latestModel';
import { RecommendedStrip } from './RecommendedStrip';
import { SearchReportsInput } from './SearchReportsInput';
import { WantedColumn } from './WantedColumn';

/** Latest from props, for its stories (story-only; nothing in the app imports it). */

export const NOW = BOARD_NOW;
const HOUR = 3_600_000;
/** The boards' clock: Smith Pond crossed its fifth night this morning, read as of yesterday. */
export const MATCH = {
  ...MATCH_NOW,
  eventMs: NOW + 5 * HOUR,
  eventDayMs: NOW + 5 * HOUR,
  asOfDayMs: NOW - 24 * HOUR,
};

export const PAT: PostCardData = {
  postId: 'post-pat',
  title: 'Mascoma South, first real day',
  body: 'Black ice from the Shaker Bridge launch to the islands, a skim of new snow past them. Drilled 5″ off the beach and 4″ near the islands. Wind came up from the northwest around noon and the surface went from glass to a little rough.',
  latestSkateEndTime: CARD_PAT.skateEndTime,
  author: CARD_PAT.author,
  blocked: false,
  isFavorite: false,
  omittedCount: 0,
  reports: [CARD_PAT],
} as PostCardData;

export const CRYSTAL: FeedCardData = {
  ...CARD_PAT,
  reportId: 'rec-crystal',
  waterBodyId: 'crystal',
  bodyName: 'Crystal Lake',
  subAreaName: undefined,
  skateQuality: 'great',
  iceTypes: [],
  surfaceTags: ['glass'],
} as FeedCardData;

export const WANTED = groupWanted(
  [
    {
      _id: 'b1',
      waterBodyId: 'mascoma',
      waterBodyName: 'Mascoma Lake',
      subAreaName: 'Mascoma North',
      requester: { displayName: 'Rob Tremblay' },
      fulfillingCount: 0,
      createdAt: 1,
      expiresAt: NOW + 5 * 86_400_000 + 60_000,
    },
    {
      _id: 'b2',
      waterBodyId: 'mascoma',
      waterBodyName: 'Mascoma Lake',
      subAreaName: 'Mascoma North',
      requester: { displayName: 'Ana Morales' },
      fulfillingCount: 0,
      createdAt: 2,
      expiresAt: NOW + 3 * 86_400_000,
    },
    {
      _id: 'b3',
      waterBodyId: 'mascoma',
      waterBodyName: 'Mascoma Lake',
      subAreaName: 'Mascoma North',
      requester: { displayName: 'Matt Ochs' },
      fulfillingCount: 0,
      createdAt: 3,
      expiresAt: NOW + 2 * 86_400_000,
    },
  ],
  3,
);

export const noop = () => {};

/** What stands over the page in a story: the bar's room, at either size. */
const bar = <div className="h-(--size-top) border-b border-line" />;
const phoneBar = <div className="h-13 border-b border-line" />;

export interface PageProps {
  initial?: FeedFilters;
  state?: FeedState;
  weatherAvailable?: boolean;
  search?: string;
  wanted?: boolean;
  /** Wanted at one line a place, as the page asks for it where it leads the feed. */
  compact?: boolean;
  report?: ReactNode;
  /** Nowhere to measure a drive time from (D677). */
  homeUnset?: boolean;
  feed?: Partial<FeedColumnProps>;
  onFilters?: (next: FeedFilters) => void;
}

/** One Latest page from props, in the frame that scrolls it, its filters held in story state. */
export function Page({
  initial = { qualityFloor: 'good', radiusMinutes: 60 },
  state = 'feed',
  weatherAvailable = true,
  search,
  wanted = false,
  compact = false,
  report,
  homeUnset = false,
  feed,
  onFilters,
}: PageProps) {
  const [filters, setFilters] = useState<FeedFilters>(initial);
  const [refiltered, setRefiltered] = useState(0);
  const change = (next: FeedFilters) => {
    setFilters(next);
    setRefiltered((times) => times + 1);
    onFilters?.(next);
  };
  const weatherOn = filters.weather !== undefined;
  const props: FeedColumnProps = {
    state,
    sections: latestSections(
      search !== undefined ? [PAT] : [PAT, POST_ANA],
      new Set(),
      weatherOn ? [MATCH] : [],
      true,
      NOW,
      { lift: search === undefined },
    ),
    now: NOW,
    canLoadMore: true,
    loadingMore: false,
    onLoadMore: noop,
    exhausted: false,
    bodiesShown: weatherOn ? 1 : null,
    recentCold: undefined,
    firstPostEnd: PAT.latestSkateEndTime,
    reportHref: (id) => `/latest?report=${id}`,
    onOpenReport: noop,
    onOpenLake: noop,
    onClearFilters: () => change({}),
    onWeatherOff: noop,
    onOpenMap: noop,
    onClearSearch: noop,
    onClearSkater: noop,
    noHome:
      homeUnset && filters.radiusMinutes !== undefined
        ? { line: DRIVE_TIME_NO_HOME.overReports, onSet: noop }
        : undefined,
    header:
      search !== undefined ? (
        <p className="m-0 text-body text-fg1">
          {searchSummary({ query: search, matched: 3, truncated: false, filtersOn: false })}
        </p>
      ) : undefined,
    ...feed,
  };
  return (
    <StoryRouter>
      <SkaterFrame className="h-full" topBar={bar} phoneChrome={phoneBar} page="/latest">
        <LatestFrame
          refiltered={refiltered}
          filters={
            <FilterColumn
              filters={filters}
              onChange={change}
              weather={{ available: weatherAvailable, asOfDayMs: NOW - 86_400_000 }}
              search={
                search !== undefined ? (
                  <SearchReportsInput value={search} onCommit={noop} />
                ) : undefined
              }
              onShowOnMap={noop}
              homeUnset={homeUnset}
              homeLink={<Button size="xs">{homeUnset ? 'Set home' : <ChangeHomeLabel />}</Button>}
            />
          }
          feed={<FeedColumn {...props} />}
          recommended={
            state === 'no-reports' || state === 'loading' ? null : (
              <RecommendedStrip
                bundles={[
                  { waterBodyId: 'crystal', cards: [CRYSTAL, { ...CRYSTAL, reportId: 'c2' }] },
                ]}
                now={NOW}
                reportHref={(id) => `/latest?report=${id}`}
                onOpenReport={noop}
              />
            )
          }
          aside={
            state === 'no-reports' || state === 'loading' ? null : (
              <WantedColumn
                places={wanted ? WANTED : []}
                now={NOW}
                onOpenBounty={noop}
                compact={compact}
              />
            )
          }
          report={report}
        />
      </SkaterFrame>
    </StoryRouter>
  );
}

/** The posts of a list under "at least 3 in", a minute apart, the first two pages' worth. */
const GROUP_OF: readonly FilterGroup[] = ['gives', 'leavesOut', 'someUnder', 'leavesOut'];
const IN_GROUPS: PostCardData[] = Array.from({ length: 24 }, (_, i) => {
  const group = GROUP_OF[i % GROUP_OF.length] as FilterGroup;
  return {
    ...POST_ANA,
    postId: `grouped-${i}`,
    title: `${group} ${i}`,
    latestSkateEndTime: PAT.latestSkateEndTime - i * 60_000,
    reports: [
      {
        ...CARD_PAT,
        reportId: `grouped-${i}`,
        // One that warns, well down the last group.
        ...(i === 7 ? { suitability: 'dont_go' } : {}),
        filterFit:
          group === 'someUnder'
            ? {
                group,
                thickest: { valueCm: 7.62, method: 'measured' },
                thinnest: { valueCm: 4.445, method: 'measured', place: 'by the inlet' },
              }
            : { group },
      },
    ],
  } as PostCardData;
});

const THIN = { thinIce: { underTwo: true, throughout: true, found: '1.5″' } };
const LEFT_OUT = leftOutLine(
  [{ reportId: 'out-1', ...THIN }, { reportId: 'out-2', ...THIN }, { reportId: 'out-3' }],
  {
    filters: { thicknessFloorCm: 7.62 },
    units: 'us',
    exhausted: true,
    listed: true,
    above: new Set(),
  },
);

/** The same first page with nothing to warn of, then a last one that's all for the last group, and warns. */
const FOR_THE_LAST: PostCardData[] = IN_GROUPS.map((post, i) => ({
  ...post,
  reports: post.reports.map((report) => ({
    ...report,
    suitability: i === 14 ? 'dont_go' : CARD_PAT.suitability,
    ...(i >= 12 ? { filterFit: { group: 'leavesOut' as const } } : {}),
  })),
}));

/**
 * Latest in its groups (D675), whose pages really come, half a second after they're asked for.
 * `lastOnly`: everything the last page brings is for the last group.
 */
export function GroupsHarness({
  lastOnly = false,
  nothingMore = false,
  ...page
}: Omit<PageProps, 'feed' | 'initial'> & {
  lastOnly?: boolean;
  /** The filters leave out every page that comes. */
  nothingMore?: boolean;
}) {
  const all = lastOnly ? FOR_THE_LAST : IN_GROUPS;
  const [filters, setFilters] = useState<FeedFilters>({
    thicknessFloorCm: 7.62,
    radiusMinutes: 60,
  });
  const [size, setSize] = useState(12);
  const [loading, setLoading] = useState(false);
  const [asked, setAsked] = useState<FilterGroup>();
  const [stops, setStops] = useState<GroupStops>({});
  const [noneFor, setNoneFor] = useState<FilterGroup>();
  const exhausted = size >= IN_GROUPS.length;
  const loaded = {
    posts: all.slice(0, size),
    bodies: [],
    exhausted,
    recommendedIds: new Set<string>(),
  };
  const groups = latestFeedGroups({ ...loaded, filters, units: 'us', stops });
  return (
    <Page
      {...page}
      initial={filters}
      onFilters={setFilters}
      feed={{
        sections: [],
        groups,
        canLoadMore: !exhausted && !loading,
        loadingMore: loading,
        loadingGroup: asked,
        noneFor: loading ? undefined : noneFor,
        // The last page read past some, so the line at the top has more to say by then.
        leftOut: lastOnly && exhausted ? LEFT_OUT : null,
        exhausted,
        onMoreInGroup: (key) => {
          setStops(openGroup(stops, key, loaded));
          setAsked(key);
          if (groups.some((g) => g.key === key && g.held.length > 0)) return;
          setLoading(true);
          setTimeout(() => {
            if (nothingMore) setNoneFor(key);
            else setSize(IN_GROUPS.length);
            setLoading(false);
          }, 500);
        },
      }}
    />
  );
}

/**
 * 4.5–4.7: a report open as a drawer from the right, over a scrim on the whole page. Keyboard: Enter
 * on a feed card opens it, Esc closes it, and the feed is where it was — its scroll survives, its
 * columns never move, and focus comes back to the card.
 */
export function ReportHarness({
  opened = false,
  ...page
}: { /** The page was loaded at the report's address. */ opened?: boolean } & Omit<
  PageProps,
  'report'
>) {
  const [open, setOpen] = useState(opened);
  return (
    <Page
      {...page}
      feed={{
        ...page.feed,
        onOpenReport: () => setOpen(true),
        selectedReportId: open ? CARD_PAT.reportId : undefined,
      }}
      report={
        open ? (
          <PanelDrawer
            backTo="Latest"
            label="Report"
            returnKey={`report:${CARD_PAT.reportId}`}
            onClose={() => setOpen(false)}
          >
            <ReportPanelView data={REPORT_PAT} />
          </PanelDrawer>
        ) : undefined
      }
    />
  );
}
