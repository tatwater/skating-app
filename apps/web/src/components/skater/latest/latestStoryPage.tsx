import type { FeedCardData, FeedFilters, PostCardData } from '@skating/core';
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
              homeLink={
                <Button size="xs">
                  <ChangeHomeLabel />
                </Button>
              }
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
