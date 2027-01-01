import * as Sentry from '@sentry/tanstackstart-react';
import { api } from '@skating/convex/api';
import {
  askLeftOut,
  cameUpEmpty,
  type FeedFilters,
  type FilterGroup,
  filtersGroup,
  filtersToAsk,
  type GroupStops,
  hasWeatherFilter,
  LATEST_HEADS_WAIT_MS,
  latestFeedGroups,
  leftOutLine,
  MORE_NOT_LOADED,
  noHomeLine,
  notLoadedLine,
  notLoadedPosts,
  onFilteredCard,
  openGroup,
  POST_STILL_NOT_LOADED,
  type PostCardData,
  type SoughtPage,
  saysGroups,
  splitLeftOut,
  withoutWeatherFilter,
} from '@skating/core';
import { useCanGoBack, useNavigate, useRouter, useRouterState } from '@tanstack/react-router';
import { useQueries, useQuery } from 'convex/react';
import type { Value } from 'convex/values';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useAnalytics } from '@/lib/analytics';
import { isConfigured } from '@/lib/env';
import { useFeatureFlag } from '@/lib/featureFlags';
import { activeFilterCount } from '@/lib/feedFilters';
import { useFeedFilters } from '@/lib/feedFiltersStore';
import { useUnits } from '@/lib/units';
import { useMinuteNow } from '@/lib/useMinuteNow';
import { usePagesThatFit } from '@/lib/usePagesThatFit';
import { useIsMidWidth, useIsPhone } from '@/lib/usePhoneLayout';
import { useSignedInArgs, useSignedInQueries } from '../../../lib/signedInArgs';
import { Button } from '../../kit/button';
import { toast } from '../../kit/toast';
import { PostPhotoHost } from '../cards/PostPhotos';
import { markWaterBodyOpenSource } from '../lake/openSource';
import { flagPhoto } from '../panels/FlagDialog';
import { CLOSING_MS, panelLinkState, panelSourceOf } from '../panels/panelNavigation';
import { ReportPanel } from '../panels/ReportPanel';
import { AccidentStrip } from './AccidentStrip';
import { FeedColumn } from './FeedColumn';
import { ChangeHomeLabel, FilterColumn } from './FilterColumn';
import { useHiddenAccidents } from './hiddenAccidents';
import { LatestFrame } from './LatestFrame';
import { LatestMapView } from './LatestMapView';
import {
  changedFilters,
  groupWanted,
  latestFeedState,
  latestSections,
  type OpenBountyRow,
  type PageStatus,
  RECENT_COLD,
  searchSummary,
} from './latestModel';
import type { LatestSearch } from './latestSearch';
import { RecommendedStrip } from './RecommendedStrip';
import { SearchReportsInput } from './SearchReportsInput';
import { WantedColumn } from './WantedColumn';

/** How many posts a page of the feed asks for. */
export const PAGE_SIZE = 20;

/** How many places *Wanted near you* lists, and how many open bounties it reads to find them. */
const WANTED_PLACES = 3;
const WANTED_READ = 24;

/** A post asked for again that came back no better, or a next page that didn't come (D705). */
const saidRefused = (what: 'again' | 'more') =>
  toast({ title: what === 'again' ? POST_STILL_NOT_LOADED : MORE_NOT_LOADED, tone: 'bad' });

/** A search leaves nothing out: no strip stands over it. */
const NONE_ABOVE: ReadonlySet<string> = new Set();

/** The first page only, for what the paging drops: `matched`, `truncated`, `skaterUnavailable`. */
const META_PAGE = { numItems: 1, cursor: null };

/**
 * `/latest` (B03 §1.2, row 4): filters left, the feed center, Recommended and *Wanted near you*
 * right. The filters are the saved D166 row (`useFeedFilters`) — the same store the Explore map dims
 * by — and only the transient view rides the URL (D242): `?report=` opens a report as a drawer from
 * the right, `?q=` searches (flagged), `?skater=` narrows to one person (flagged), `?view=map` puts
 * the matches on the region map.
 */
export function LatestPage({ search }: { search: LatestSearch }) {
  const navigate = useNavigate();
  const router = useRouter();
  const canGoBack = useCanGoBack();
  const midWidth = useIsMidWidth();
  const phone = useIsPhone();
  const locationState = useRouterState({ select: (s) => s.location.state });
  const analytics = useAnalytics();
  const filters = useFeedFilters();
  const textSearch = useFeatureFlag('latest-text-search', false);
  const skaterFilter = useFeatureFlag('latest-skater-filter', false);

  const query = textSearch ? search.q : undefined;
  const skater = skaterFilter ? search.skater : undefined;
  const searching = query !== undefined;
  const chosen = filters.value;
  // One clock for the page, which moves by itself: left open over midnight, *Today* is *Yesterday* (D678).
  const now = useMinuteNow();
  // A drive time with nowhere to start leaves nothing out, and the page says so (D677). It isn't asked for,
  // either: a server from before that would answer with no reports.
  const profile = useQuery(api.profiles.current, useSignedInArgs({}));
  const { asked: value, homeUnset: homeless } = filtersToAsk(chosen, profile, now);
  const skaterArg = skater !== undefined ? { skater } : {};

  // ── The feed: the filtered list, or the search over it ───────────────────────────────────────
  const feed = usePagesThatFit(
    api.posts.listFeed,
    useSignedInArgs(searching ? 'skip' : { filters: askLeftOut(value), ...skaterArg }),
    { initialNumItems: PAGE_SIZE, onRefused: saidRefused },
  );
  const found = usePagesThatFit(
    api.posts.searchFeed,
    useSignedInArgs(
      query !== undefined ? { query, filters: askLeftOut(value), ...skaterArg } : 'skip',
    ),
    { initialNumItems: PAGE_SIZE, onRefused: saidRefused },
  );
  const page = searching ? found : feed;
  const searchMeta = useQuery(
    api.posts.searchFeed,
    useSignedInArgs(
      query !== undefined
        ? { query, filters: value, ...skaterArg, paginationOpts: META_PAGE, plain: true }
        : 'skip',
    ),
  );
  const skaterMeta = useQuery(
    api.posts.listFeed,
    useSignedInArgs(
      !searching && skater !== undefined
        ? { filters: value, skater, paginationOpts: META_PAGE, plain: true }
        : 'skip',
    ),
  );
  const skaterUnavailable =
    skater !== undefined &&
    ((searching ? searchMeta : skaterMeta) as { skaterUnavailable?: true } | undefined)
      ?.skaterUnavailable === true;

  // Under a filter a report can leave unanswered, the list is in groups (D675), each newest first.
  const asksGroups = filtersGroup(value);
  // The viewer's favorite Posts, up front, so each section's favorites lead it from its first draw
  // (D292). Not under a search or one skater's list, nor in groups: each promises newest first.
  const everyone = !searching && skater === undefined;
  const lift = everyone && !asksGroups;
  // Through `useQueries`, which hands a failure back instead of throwing: a failed read lifts
  // nothing, and Latest stays up, newest first. The object is keyed on the filters' content, since
  // `useQueries` re-subscribes on a new one.
  const filtersKey = JSON.stringify(value);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the filters' content, not identity.
  const favoriteQueries = useMemo(
    () =>
      lift
        ? {
            favorites: {
              query: api.posts.listFavoritePosts,
              // `useQueries` types its args as plain values; the filters are a plain JSON object.
              args: { filters: value as Record<string, Value> },
            },
          }
        : ({} as Record<string, never>),
    [lift, filtersKey],
  );
  const favoriteRead = useQueries(useSignedInQueries(favoriteQueries)).favorites as
    | PostCardData[]
    | Error
    | undefined;
  const favoritePosts = favoriteRead instanceof Error ? [] : favoriteRead;
  useEffect(() => {
    if (favoriteRead instanceof Error && isConfigured.sentry) Sentry.captureException(favoriteRead);
  }, [favoriteRead]);

  // Recommended filter-breakers (D50): their own strip, and out of the feed so none shows twice.
  const recommended = useQuery(api.reports.recommended, useSignedInArgs({}));
  // Accidents first (D503): the strip over it, less what this reader has put away. A lake in the
  // strip isn't praised beside it, hidden here or not, and its great report keeps its place in the list.
  const accidents = useQuery(api.accidents.strip, useSignedInArgs({}));
  const { hidden, hide } = useHiddenAccidents();
  const accidentCards = accidents?.filter((card) => !hidden.has(card.reportId)) ?? [];
  const accidentLakes = new Set(accidents?.map((card) => card.waterBodyId));
  const praised = recommended?.filter((rec) => !accidentLakes.has(rec.waterBodyId)) ?? [];
  // What a strip above the list already shows, for the list to leave out.
  const aboveIds = new Set([
    ...accidentCards.map((c) => c.reportId),
    ...praised.flatMap((rec) => rec.cards.map((c) => c.reportId)),
  ]);

  // The lakes the weather filter matched (D165), among the posts — not under a search, and not
  // when the skater asked for reports only.
  const discovery = useQuery(api.weatherDiscovery.status, {});
  const weatherOn = hasWeatherFilter(value) && !searching && skater === undefined;
  const wantBodies = weatherOn && !value.onlyReports;
  const bodyResults = useQuery(
    api.weatherDiscovery.listBodyResults,
    wantBodies ? { filters: value } : 'skip',
  );

  const wantedRows = useQuery(
    api.bounties.listOpen,
    useSignedInArgs({ sortByHome: true, limit: WANTED_READ }),
  );
  const wanted = useMemo(
    () =>
      wantedRows === undefined
        ? undefined
        : groupWanted(wantedRows as readonly OpenBountyRow[], WANTED_PLACES),
    [wantedRows],
  );

  const status = page.status as PageStatus;
  const { posts, leftOut: outOfReach } = splitLeftOut(page.results as PostCardData[]);
  const bodies = bodyResults?.results ?? [];
  // The sections wait for what decides their heads (D292): drawn before the favorites, the matched
  // lakes or the strips above answer, a favorite would move at the top of a section a moment
  // later (the strips decide it too: a Post whose favorite member one took isn't lifted).
  const headsReady =
    (!lift || favoritePosts !== undefined) &&
    (!wantBodies || bodyResults !== undefined) &&
    (!everyone || (recommended !== undefined && accidents !== undefined));
  // Never longer than `LATEST_HEADS_WAIT_MS` once the first page is in, per filter set. A list that
  // drew on the timeout lifts nothing for that filter set: a late answer would otherwise lift a
  // favorite above a section the reader already saw.
  const [waitedOutFor, setWaitedOutFor] = useState<string | null>(null);
  const pageIn = status !== 'LoadingFirstPage';
  useEffect(() => {
    if (headsReady || !pageIn) return;
    const timer = setTimeout(() => setWaitedOutFor(filtersKey), LATEST_HEADS_WAIT_MS);
    return () => clearTimeout(timer);
  }, [headsReady, pageIn, filtersKey]);
  const waitedOut = waitedOutFor === filtersKey;
  const headsKnown = headsReady || (pageIn && waitedOut);
  const liftNow = lift && !waitedOut;
  const exhausted = status === 'Exhausted';
  const leftOut = searching ? NONE_ABOVE : aboveIds;
  // Only on the server's word: one from before groups gives none, and its list is as it always was.
  const grouped = asksGroups && saysGroups(posts);
  // How far each group has been drawn, for this list and these filters only.
  const units = useUnits();
  const listKey = `${filtersKey}|${query ?? ''}|${skater ?? ''}`;
  const [asked, setAsked] = useState<{ list: string; last: FilterGroup; stops: GroupStops }>();
  // Gone with the list it was for: one come back to starts over at its first page, and so does this.
  if (asked !== undefined && asked.list !== listKey) setAsked(undefined);
  const stops = asked?.list === listKey ? asked.stops : {};
  const loaded = { posts, bodies, exhausted, recommendedIds: leftOut };
  const groups = grouped
    ? latestFeedGroups({ ...loaded, filters: value, units, stops })
    : undefined;
  // Which heading is true of a post that came without its reports, nobody knows: they're after the last.
  const notLoaded = grouped ? notLoadedPosts(posts) : [];
  const [sought, setSought] = useState<SoughtPage>();
  // Gone with its list too, which asks for nothing when it's come back to.
  if (sought !== undefined && sought.list !== listKey) setSought(undefined);
  const rowsFor = (of: FilterGroup | 'list') => {
    if (of === 'list') return rowCount;
    const group = groups?.find((g) => g.key === of);
    // One that came without its reports may be this group's: nobody can say there was nothing.
    return group && group.rows.length + group.held.length + notLoaded.length;
  };
  const loadMoreFor = (of: FilterGroup | 'list') => {
    setSought({ list: listKey, for: of, rows: rowsFor(of) ?? 0 });
    page.loadMore(PAGE_SIZE);
  };
  const moreInGroup = (key: FilterGroup) => {
    setAsked({ list: listKey, last: key, stops: openGroup(stops, key, loaded) });
    // What's already here is let in first; only a group with nothing waiting reads another page.
    if (groups?.some((g) => g.key === key && g.held.length === 0)) loadMoreFor(key);
  };
  const sections = grouped
    ? []
    : latestSections(posts, leftOut, bodies, exhausted, now, {
        lift: liftNow,
        favorites: favoritePosts ?? [],
      });
  const rowCount =
    groups?.reduce((n, g) => n + g.rows.length + g.held.length, notLoaded.length) ??
    sections.reduce((n, s) => n + s.items.length, 0);
  const state = headsKnown
    ? latestFeedState({
        status,
        rowCount,
        filters: value,
        weatherAvailable: discovery?.available,
        searching,
        skaterUnavailable,
      })
    : 'loading';

  // 4.10: nothing reported this season — show the lakes with a recent run of cold nights.
  const recentCold = useQuery(
    api.weatherDiscovery.listBodyResults,
    state === 'no-reports' && skater === undefined ? { filters: { weather: RECENT_COLD } } : 'skip',
  );

  // ── Navigation ───────────────────────────────────────────────────────────────────────────────
  // Counted, not read off the filters: the saved ones arriving change them too, and move nothing. Nor
  // does a box left as it was, which says its number again when the reader presses a post far below.
  const [refiltered, setRefiltered] = useState(0);
  const setFilters = useCallback(
    (next: FeedFilters) => {
      const changed = changedFilters(chosen, next);
      for (const filter of changed) analytics.capture('latest_filter_changed', { filter });
      filters.set(next);
      if (changed.length > 0) setRefiltered((times) => times + 1);
    },
    [analytics, filters, chosen],
  );

  const setSearch = useCallback(
    (patch: Partial<LatestSearch>, options: { replace?: boolean; state?: unknown } = {}) =>
      void navigate({
        to: '/latest',
        search: (prev: Record<string, unknown>) => ({ ...prev, ...patch }),
        resetScroll: false,
        ...(options.replace ? { replace: true } : {}),
        ...(options.state !== undefined ? { state: options.state as never } : {}),
      } as never),
    [navigate],
  );

  const reportHref = useCallback(
    (reportId: string) => `/latest?report=${encodeURIComponent(reportId)}`,
    [],
  );
  const openReport = useCallback(
    (reportId: string) => {
      analytics.capture('latest_report_opened');
      setSearch({ report: reportId }, { state: panelLinkState('latest') });
    },
    [analytics, setSearch],
  );
  // Esc and "Back to Latest": a step back when the card was opened from this feed; a deep link has
  // no step to take, so the param goes with `replace` (§1.8) — the feed's scroll is untouched.
  const openedHere = panelSourceOf(locationState) === 'latest';
  const shown = useRef(search.report);
  const closedAt = useRef(Number.NEGATIVE_INFINITY);
  useLayoutEffect(() => {
    shown.current = search.report;
    closedAt.current = Number.NEGATIVE_INFINITY;
  }, [search.report]);
  const closeReport = useCallback(() => {
    // Once a report: a second press before the browser has stepped back, or a delete answered after it
    // has, would step past Latest. Held off for a moment only, as a card's is (`useClosePanel`).
    const now = Date.now();
    if (shown.current === undefined || now - closedAt.current < CLOSING_MS) return;
    closedAt.current = now;
    if (openedHere && canGoBack) router.history.back();
    else setSearch({ report: undefined }, { replace: true });
  }, [openedHere, canGoBack, router, setSearch]);

  const openLake = useCallback(
    (waterBodyId: string, sub: string | null) => {
      markWaterBodyOpenSource('latest', `/water/${encodeURIComponent(waterBodyId)}`);
      void navigate({
        to: '/water/$id',
        params: { id: waterBodyId },
        search: sub !== null ? { sub } : {},
      } as never);
    },
    [navigate],
  );
  const openBounty = useCallback(
    (bountyId: string) => {
      analytics.capture('wanted_bounty_opened');
      void navigate({
        to: '/bounty/$id',
        params: { id: bountyId },
        state: panelLinkState('latest'),
      } as never);
    },
    [analytics, navigate],
  );
  const goTo = useCallback((href: string) => router.history.push(href), [router]);

  if (search.view === 'map') {
    return (
      <LatestMapView
        filters={value}
        asOfDayMs={discovery?.asOfDayMs ?? null}
        onBack={() => setSearch({ view: undefined })}
        onClearWeather={() => setFilters(withoutWeatherFilter(chosen))}
      />
    );
  }

  const filtersOn = activeFilterCount(value) > 0;
  const header =
    query !== undefined ? (
      <ResultLine
        line={searchSummary({
          query,
          matched: searchMeta?.matched,
          truncated: searchMeta?.truncated === true,
          filtersOn,
        })}
        action="Clear search"
        attr="latest-search-clear-line"
        onAction={() => setSearch({ q: undefined }, { replace: true })}
      />
    ) : skater !== undefined && !skaterUnavailable ? (
      <ResultLine
        line={`Reports by @${skater}, newest first`}
        action="Show everyone"
        attr="latest-skater-clear-line"
        onAction={() => setSearch({ skater: undefined }, { replace: true })}
      />
    ) : undefined;

  return (
    <PostPhotoHost flag={flagPhoto}>
      <LatestFrame
        filterCount={activeFilterCount(chosen)}
        listing={[query && `q=${query}`, skater && `skater=${skater}`].filter(Boolean).join('&')}
        refiltered={refiltered}
        filters={
          <FilterColumn
            filters={chosen}
            onChange={setFilters}
            weather={discovery}
            search={
              textSearch ? (
                <SearchReportsInput
                  value={query}
                  onCommit={(q) => setSearch({ q }, { replace: true })}
                />
              ) : undefined
            }
            onShowOnMap={() => setSearch({ view: 'map' })}
            homeUnset={homeless}
            homeLink={
              <Button
                size="xs"
                data-attr="latest-change-home"
                onClick={() => goTo('/settings/home')}
              >
                {homeless ? 'Set home' : <ChangeHomeLabel />}
              </Button>
            }
          />
        }
        feed={
          <FeedColumn
            state={state}
            sections={sections}
            groups={groups}
            onMoreInGroup={moreInGroup}
            loadingGroup={asked?.list === listKey ? asked.last : undefined}
            leftOut={
              [
                leftOutLine(outOfReach, {
                  filters: value,
                  units,
                  exhausted,
                  listed: rowCount > 0,
                  above: leftOut,
                }),
                notLoadedLine(notLoaded.length),
              ]
                .filter(Boolean)
                .join(' ') || null
            }
            notLoaded={notLoaded}
            onTryAgain={page.tryAgain}
            retryingIds={page.trying}
            noHome={
              homeless && chosen.radiusMinutes !== undefined
                ? { line: noHomeLine(posts, bodies), onSet: () => goTo('/settings/home') }
                : undefined
            }
            homeUnset={homeless}
            now={now}
            header={header}
            canLoadMore={status === 'CanLoadMore'}
            loadingMore={status === 'LoadingMore'}
            onLoadMore={() => loadMoreFor('list')}
            noneFor={cameUpEmpty(sought, {
              list: listKey,
              // Not of a page that didn't come.
              canLoadMore: status === 'CanLoadMore' && !page.failed,
              rowsFor,
            })}
            exhausted={exhausted}
            bodiesShown={
              bodyResults !== undefined && !bodyResults.exhausted
                ? bodyResults.results.length
                : null
            }
            recentCold={recentCold?.results}
            firstPostEnd={searching ? null : (posts[0]?.latestSkateEndTime ?? null)}
            reportHref={reportHref}
            onOpenReport={openReport}
            selectedReportId={search.report}
            onOpenLake={openLake}
            onClearFilters={() => setFilters({})}
            onWeatherOff={() => setFilters(withoutWeatherFilter(chosen))}
            onOpenMap={() => goTo('/')}
            onClearSearch={() => setSearch({ q: undefined }, { replace: true })}
            onClearSkater={() => setSearch({ skater: undefined }, { replace: true })}
          />
        }
        accidents={
          accidentCards.length > 0 ? (
            <AccidentStrip
              cards={accidentCards}
              now={now}
              reportHref={reportHref}
              onOpenReport={openReport}
              onHide={hide}
            />
          ) : undefined
        }
        recommended={
          praised.length > 0 ? (
            <RecommendedStrip
              bundles={praised}
              now={now}
              reportHref={reportHref}
              onOpenReport={openReport}
            />
          ) : undefined
        }
        aside={
          <WantedColumn
            places={wanted}
            now={now}
            onOpenBounty={openBounty}
            compact={midWidth}
            ownPane={phone}
          />
        }
        report={
          search.report !== undefined ? (
            <ReportPanel
              key={search.report}
              reportId={search.report}
              host={{
                backTo: 'Latest',
                onClose: closeReport,
                askedCm: onFilteredCard(search.report, posts, leftOut)
                  ? value.thicknessFloorCm
                  : undefined,
              }}
            />
          ) : undefined
        }
      />
    </PostPhotoHost>
  );
}

/** Over the feed: what this list is (a search, one person's reports) and the way back out. */
function ResultLine({
  line,
  action,
  attr,
  onAction,
}: {
  line: string;
  action: string;
  attr: string;
  onAction: () => void;
}) {
  return (
    <div data-slot="latest-result-line" className="flex items-center gap-(--space-3)">
      <p className="ph-no-capture m-0 min-w-0 text-body text-fg1" aria-live="polite">
        {line}
      </p>
      <Button size="xs" className="ml-auto shrink-0" data-attr={attr} onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}
