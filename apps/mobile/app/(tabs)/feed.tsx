import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import * as Sentry from '@sentry/react-native';
import { api } from '@skating/convex/api';
import {
  ACCIDENT_STRIP_TITLE,
  askLeftOut,
  type BodyResultData,
  cameUpEmpty,
  type FeedCardData,
  type FilterGroup,
  filtersGroup,
  filtersToAsk,
  formatSeason,
  type GroupStops,
  hasWeatherFilter,
  LATEST_HEADS_WAIT_MS,
  latestFeedGroups,
  latestFeedSections,
  leftOutLine,
  MORE_NOT_LOADED,
  noHomeLine,
  notLoadedLine,
  notLoadedPosts,
  onFilteredCard,
  POST_STILL_NOT_LOADED,
  POST_TRY_AGAIN,
  type PostCardData,
  postCardForCachedReport,
  type SoughtPage,
  saysGroups,
  seasonOf,
  splitLeftOut,
} from '@skating/core';
import { useQueries, useQuery } from 'convex/react';
import type { Value } from 'convex/values';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, H1, Paragraph, Spinner, Text, useTheme, YStack } from 'tamagui';
import { AccidentStripCard } from '../../src/components/AccidentStory';
import { BodyResultCard } from '../../src/components/BodyResultCard';
import { FeedFilterBar } from '../../src/components/FeedFilterBar';
import { MapSelectionProvider } from '../../src/components/MapSelectionContext';
import { PostCard } from '../../src/components/PostCard';
import { ProfileSearch } from '../../src/components/ProfileSearch';
import { RecommendedCard } from '../../src/components/RecommendedCard';
import { ReportDetail } from '../../src/components/ReportDetail';
import { useToast } from '../../src/components/Toast';
import { recommendedBesideStrip, stripCards } from '../../src/lib/accidentStrip';
import { useHiddenAccidents } from '../../src/lib/accidentStripStore';
import { useFeedFilters } from '../../src/lib/feedFiltersStore';
import { feedHeads } from '../../src/lib/feedHeads';
import {
  type GroupedItem,
  type GroupPaging,
  groupedItems,
  moreOfGroup,
  readingBegan,
  topLine,
} from '../../src/lib/groupedFeed';
import { cacheReports, loadCachedReports } from '../../src/lib/reportCache';
import { useSignedInArgs, useSignedInQueries } from '../../src/lib/signedInArgs';
import { useUnits } from '../../src/lib/unitsStore';
import { useMinuteTick } from '../../src/lib/useMinuteTick';
import { usePagesThatFit } from '../../src/lib/usePagesThatFit';

/** The strip above the list (D503), through `useQueries`: a failed read shows none and costs no feed. */
const STRIP_QUERY = { strip: { query: api.accidents.strip, args: {} } };

/** How many posts a page asks for, until one has to be smaller (`usePagesThatFit`). */
const PAGE_SIZE = 20;

/**
 * A row in the interleaved feed list: a recency section header, a report card (decision #5), or a
 * `recommended` filter-breaking bundle interleaved near the top (D50 decisions 13–15).
 */
type FeedListItem =
  | { kind: 'header'; key: string; label: string }
  | { kind: 'card'; key: string; data: PostCardData }
  | { kind: 'body'; data: BodyResultData }
  /** What only a list in groups has: each group's foot, its empty line, the warnings further down (D675). */
  | GroupedItem
  | { kind: 'recommended'; key: string; cards: FeedCardData[] }
  /** Someone went through the ice lately (D503): the strip above everything else. */
  | { kind: 'accident'; key: string; data: FeedCardData };

/**
 * Latest tab (Phase 05, renamed from Newsfeed by A06h/D159) — the mobile mirror of web's `/feed`.
 * Reads `posts.listFeed` (global, newest skate-end time first; Posts since A10 / D186) via `usePagesThatFit` into a
 * `FlatList` with pull-to-refresh and infinite scroll, and opens a tapped report in a
 * `@gorhom/bottom-sheet` (the Phase 02a drawer pattern, reusing the shared `ReportDetail`) so the
 * feed scroll position survives. All reports are public (D13); a blocked author's report still
 * shows, de-emphasized (D3).
 *
 * Under a weather filter the list is heterogeneous (D165): `weatherDiscovery.listBodyResults`
 * supplies the lakes whose cold chain matched, and `latestFeedSections` slots them among the reports
 * by the day each crossed the requested number of nights. A lake card opens the lake on the map.
 * `posts.listFavoritePosts` names the favorites that lead each recency section (D292).
 *
 * Under a filter a report can leave unanswered the sections give way to groups (D675), web's own, from
 * the same core: what gives the detail first, then what doesn't, each newest first with its own foot.
 */
export default function NewsfeedScreen() {
  const theme = useTheme();
  const toast = useToast();
  const router = useRouter();
  const filters = useFeedFilters();
  // Moves by itself, so a screen left open over midnight has its headings right (D678).
  const now = useMinuteTick();
  // A drive time with nowhere to start leaves nothing out, and the filters say so (D677). It isn't asked
  // for, either: a server from before that would answer with no reports.
  const profile = useQuery(api.profiles.current, useSignedInArgs({}));
  const { asked: asking, homeUnset } = filtersToAsk(filters.value, profile, now);
  const weatherActive = hasWeatherFilter(asking);
  const discovery = useQuery(api.weatherDiscovery.status, {});
  const wantBodies = weatherActive && !asking.onlyReports;
  const bodyResults = useQuery(
    api.weatherDiscovery.listBodyResults,
    wantBodies ? { filters: asking } : 'skip',
  );
  const {
    results: items,
    status,
    loadMore,
    tryAgain,
    trying,
    failed,
  } = usePagesThatFit(api.posts.listFeed, useSignedInArgs({ filters: askLeftOut(asking) }), {
    initialNumItems: PAGE_SIZE,
    onRefused: (what) => toast(what === 'again' ? POST_STILL_NOT_LOADED : MORE_NOT_LOADED),
  });
  const { posts: results, leftOut } = useMemo(() => splitLeftOut(items), [items]);
  const units = useUnits();
  const asksGroups = filtersGroup(asking);

  // Offline read-cache (decision #8): cache the feed cards we render, and fall back to the cache when
  // the live query has nothing yet (on the ice with no signal). Cached cards load once on mount.
  // The cache stays per Report (the per-body read wants it that way); a cached card comes back as
  // the one-Report Post it belongs to (A10 / D186).
  const [cached] = useState(() => loadCachedReports().map(postCardForCachedReport));
  useEffect(() => {
    if (results.length > 0) cacheReports(results.flatMap((p) => p.reports));
  }, [results]);

  // Pre-cache the viewer's favorites' recent reports (decision #8) so a followed lake reads back
  // offline even if it never scrolled past in the feed. Refreshes whenever the favorite set changes.
  const favorites = useQuery(api.waterBodyFavorites.listForUser, {});
  const favoriteCards = useQuery(
    api.reports.recentCardsForBodies,
    useSignedInArgs(
      favorites && favorites.length > 0
        ? { waterBodyIds: favorites.map((f) => f.waterBodyId) }
        : 'skip',
    ),
  );
  useEffect(() => {
    if (favoriteCards && favoriteCards.length > 0) cacheReports(favoriteCards);
  }, [favoriteCards]);
  // The viewer's favorite Posts, up front: the only ones lifted to the top of their section (D292).
  // Through `useQueries`, which hands a failure back instead of throwing: a failed read lifts
  // nothing and the feed stays up. Keyed on the filters' content: a new object re-subscribes.
  const filtersKey = JSON.stringify(asking);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the filters' content, not identity.
  const favoriteQueries = useMemo(
    () =>
      // In groups nothing is lifted, so there's nothing to read.
      asksGroups
        ? ({} as Record<string, never>)
        : {
            favorites: {
              query: api.posts.listFavoritePosts,
              // `useQueries` types its args as plain values; the filters are a plain JSON object.
              args: { filters: asking as Record<string, Value> },
            },
          },
    [filtersKey],
  );
  const favoriteRead = useQueries(useSignedInQueries(favoriteQueries)).favorites as
    | PostCardData[]
    | Error
    | undefined;
  const favoritePosts = asksGroups || favoriteRead instanceof Error ? [] : favoriteRead;
  useEffect(() => {
    if (favoriteRead instanceof Error) Sentry.captureException(favoriteRead);
  }, [favoriteRead]);

  // Recommended filter-breaking bundles (D50) — a separate query interleaved near the top, never spliced
  // into the paginated feed. Renders nothing (the common case) when nothing exceptional qualifies.
  const recommendedRead = useQuery(api.reports.recommended, useSignedInArgs({}));
  // The accident strip (D503), without the cards put away on this phone, which keep their own place
  // in the list below.
  const stripRead = useQueries(useSignedInQueries(STRIP_QUERY)).strip as
    | FeedCardData[]
    | Error
    | undefined;
  const strip = stripRead instanceof Error ? [] : stripRead;
  const hiddenAccidents = useHiddenAccidents();
  const accidents = stripCards(strip, hiddenAccidents);
  useEffect(() => {
    if (stripRead instanceof Error) Sentry.captureException(stripRead);
    else if (stripRead && stripRead.length > 0) cacheReports(stripRead);
  }, [stripRead]);
  const recommended =
    recommendedRead === undefined || strip === undefined
      ? undefined
      : recommendedBesideStrip(recommendedRead, strip);
  // The sections wait for what decides their heads; the offline cache stands in meanwhile. Never
  // longer than `LATEST_HEADS_WAIT_MS` once the first live page is in, per filter set.
  const [waitedOutFor, setWaitedOutFor] = useState<string | null>(null);
  const pageIn = results.length > 0 || status !== 'LoadingFirstPage';
  const headsAnswered =
    favoritePosts !== undefined &&
    (!wantBodies || bodyResults !== undefined) &&
    recommended !== undefined;
  useEffect(() => {
    if (headsAnswered || !pageIn) return;
    const timer = setTimeout(() => setWaitedOutFor(filtersKey), LATEST_HEADS_WAIT_MS);
    return () => clearTimeout(timer);
  }, [headsAnswered, pageIn, filtersKey]);
  const {
    showCached: isOfflineFallback,
    headsKnown,
    lift,
  } = feedHeads({
    resultsCount: results.length,
    status,
    cachedCount: cached.length,
    favoritesLoaded: favoritePosts !== undefined,
    bodiesWanted: wantBodies,
    bodiesLoaded: bodyResults !== undefined,
    recommendedLoaded: recommended !== undefined,
    waitedOut: waitedOutFor === filtersKey,
  });
  const feedData = isOfflineFallback ? cached : results;
  const listStatus = headsKnown ? status : 'LoadingFirstPage';
  const recommendedItems: FeedListItem[] =
    recommended && recommended.length > 0
      ? [
          { kind: 'header', key: 'header:recommended', label: 'Recommended' },
          ...recommended.map((rec) => ({
            kind: 'recommended' as const,
            key: `rec:${rec.waterBodyId}`,
            cards: rec.cards,
          })),
        ]
      : [];
  const accidentItems: FeedListItem[] =
    accidents.length > 0
      ? [
          { kind: 'header', key: 'header:accidents', label: ACCIDENT_STRIP_TITLE },
          ...accidents.map((data) => ({
            kind: 'accident' as const,
            key: `accident:${data.reportId}`,
            data,
          })),
        ]
      : [];
  // Subtract what the two strips show from the main feed — a permissive-filter viewer must not see the
  // same report both in the "Recommended" strip and in a recency section below.
  const recommendedIds = new Set([
    ...accidents.map((c) => c.reportId),
    ...(recommended?.flatMap((rec) => rec.cards.map((c) => c.reportId)) ?? []),
  ]);

  // Interleave recency scroll-divider headers (Phase 04, decision #5) into the flat list — one header
  // row per section ("Today / Yesterday / …"), then that section's cards, the up-front favorites
  // first (D292), so infinite scroll + pull-to-refresh keep working over a single `FlatList`. The
  // recommended bundles lead the list.
  // In groups instead, for the live list: what was cached was asked under other filters, so it can't say.
  // Nor can a server from before groups: then the list is as it always was.
  const inGroups = asksGroups && saysGroups(results) && headsKnown && !isOfflineFallback;
  const [asked, setAsked] = useState<{ list: string; last: FilterGroup; stops: GroupStops }>();
  // Gone with the list it was for: one come back to starts over at its first page, and so does this.
  if (asked !== undefined && asked.list !== filtersKey) setAsked(undefined);
  const stops = asked?.list === filtersKey ? asked.stops : {};
  const bodies = bodyResults?.results ?? [];
  const loaded = {
    posts: results,
    bodies,
    exhausted: status === 'Exhausted',
    recommendedIds,
  };
  const groups = inGroups ? latestFeedGroups({ ...loaded, filters: asking, units, stops }) : [];
  const notLoaded = inGroups ? notLoadedPosts(results) : [];
  const [sought, setSought] = useState<SoughtPage>();
  // Gone with its list too, which asks for nothing when it's come back to.
  if (sought !== undefined && sought.list !== filtersKey) setSought(undefined);
  const rowsFor = (of: FilterGroup | 'list') => {
    const group = groups.find((g) => g.key === of);
    // One that came without its reports may be this group's: nobody can say there was nothing.
    return group && group.rows.length + group.held.length + notLoaded.length;
  };
  const moreInGroup = (group: FilterGroup) => {
    const next = moreOfGroup(groups, group, stops, loaded);
    setAsked({ list: filtersKey, last: group, stops: next.stops });
    if (!next.loadPage) return;
    setSought({ list: filtersKey, for: group, rows: rowsFor(group) ?? 0 });
    loadMore(PAGE_SIZE);
  };
  // The line over the groups, as it was when the top of the list was last in view: see `groupedItems`.
  const top = topLine(
    groups,
    inGroups
      ? leftOutLine(leftOut, {
          filters: asking,
          units,
          exhausted: status === 'Exhausted',
          listed: groups.some((g) => g.rows.length > 0 || g.held.length > 0),
          above: recommendedIds,
        })
      : null,
    notLoadedLine(notLoaded.length),
  );
  const headHeight = useRef(Number.POSITIVE_INFINITY);
  const [keptTop, setKeptTop] = useState<{ list: string; line: string | null }>();
  const scrolledPast = (past: boolean) => {
    if (past && keptTop?.list !== filtersKey) setKeptTop({ list: filtersKey, line: top });
    else if (!past && keptTop !== undefined) setKeptTop(undefined);
  };
  const paging: GroupPaging = {
    canLoadMore: status === 'CanLoadMore',
    loadingMore: status === 'LoadingMore',
    asked: asked?.list === filtersKey ? asked.last : undefined,
    noneFor: cameUpEmpty(sought, {
      list: filtersKey,
      // Not of a page that didn't come.
      canLoadMore: status === 'CanLoadMore' && !failed,
      rowsFor,
    }),
  };
  const groupItems = groupedItems(
    groups,
    paging,
    keptTop?.list === filtersKey ? keptTop.line : top,
    notLoaded,
  );
  // The filters this list has been scrolled under. Until it has, nothing of it was read past, so the
  // pages that fill a short one go straight into their groups.
  const scrolledUnder = useRef<string | null>(null);
  const scrolled = () => {
    if (scrolledUnder.current === filtersKey) return;
    scrolledUnder.current = filtersKey;
    const began = readingBegan(groups, paging, loaded);
    if (began) setAsked({ list: filtersKey, ...began });
  };
  const sections =
    headsKnown && !inGroups
      ? latestFeedSections({
          posts: feedData,
          favorites: lift ? (favoritePosts ?? []) : [],
          // Never from the offline cache: a cached report list has no matching body list.
          bodies: isOfflineFallback ? [] : (bodyResults?.results ?? []),
          exhausted: status === 'Exhausted',
          now,
          recommendedIds,
          lift,
        })
      : [];
  const listItems: FeedListItem[] = [
    ...accidentItems,
    ...recommendedItems,
    ...groupItems,
    ...sections.flatMap((section) => [
      { kind: 'header' as const, key: `header:${section.key}`, label: section.label },
      ...section.items.map((item) =>
        item.kind === 'report'
          ? { kind: 'card' as const, key: item.data.postId, data: item.data }
          : { kind: 'body' as const, data: item.data },
      ),
    ]),
  ];

  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const sheetRef = useRef<BottomSheet>(null);
  useEffect(() => {
    if (selectedReportId) sheetRef.current?.snapToIndex(0);
    else sheetRef.current?.close();
  }, [selectedReportId]);

  // Convex queries are live, so the list is always current — pull-to-refresh is a familiar affordance
  // that just settles the spinner (there's no stale snapshot to refetch).
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    setTimeout(() => setRefreshing(false), 500);
  }, []);

  return (
    <SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom']}>
      <FlatList<FeedListItem>
        data={listItems}
        keyExtractor={(item) => (item.kind === 'body' ? `body:${item.data.waterBodyId}` : item.key)}
        contentContainerStyle={{ padding: 16, gap: 12 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        onScrollBeginDrag={scrolled}
        scrollEventThrottle={100}
        onScroll={({ nativeEvent }) => {
          // A screen reader and a keyboard move the list with no drag.
          if (nativeEvent.contentOffset.y > 0) scrolled();
          scrolledPast(nativeEvent.contentOffset.y > headHeight.current);
        }}
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          // Only under the live list, once it draws: a held or cached list would read pages unseen.
          if (isOfflineFallback || !headsKnown || status !== 'CanLoadMore') return;
          // One that didn't come is asked for again by a press: the list's end is reached again by itself.
          if (failed) return;
          // The end of a list in groups is its last group's.
          const last = groups[groups.length - 1];
          if (last && groupItems.length > 0 && scrolledUnder.current === filtersKey)
            moreInGroup(last.key);
          else loadMore(PAGE_SIZE);
        }}
        ListHeaderComponent={
          <YStack
            gap="4"
            paddingBottom="2"
            onLayout={({ nativeEvent }) => {
              headHeight.current = nativeEvent.layout.height;
            }}
          >
            <H1 color="foreground">Latest</H1>
            {isOfflineFallback ? (
              <Text color="foregroundMuted" fontSize={13}>
                Offline — showing recently saved reports.
              </Text>
            ) : null}
            <YStack gap="2">
              <Text
                color="foregroundMuted"
                fontSize={11}
                letterSpacing={1.5}
                textTransform="uppercase"
              >
                Find a skater
              </Text>
              <ProfileSearch />
            </YStack>
            <PastSeasonNotice results={feedData} now={now} />
            <FeedFilterBar
              filters={filters.value}
              onChange={filters.set}
              weather={discovery}
              noHome={
                homeUnset
                  ? { line: noHomeLine(feedData, bodies), onSet: () => router.navigate('/you') }
                  : undefined
              }
            />
          </YStack>
        }
        renderItem={({ item }) => {
          if (item.kind === 'header') {
            return (
              <Text
                color="foregroundMuted"
                fontSize={11}
                letterSpacing={1.5}
                textTransform="uppercase"
              >
                {item.label}
              </Text>
            );
          }
          if (item.kind === 'warned' || item.kind === 'none') {
            return (
              <Text
                color={item.kind === 'warned' ? 'foreground' : 'foregroundMuted'}
                fontSize={13}
                lineHeight="19px"
              >
                {item.line}
              </Text>
            );
          }
          if (item.kind === 'more') {
            return (
              <Button
                variant="quiet"
                size="md"
                disabled={item.disabled}
                opacity={item.disabled ? 0.6 : 1}
                accessible={item.spoken !== ''}
                accessibilityRole={item.end ? 'text' : 'button'}
                accessibilityLabel={item.spoken}
                accessibilityState={{ busy: item.loading, disabled: item.disabled }}
                onPress={() => moreInGroup(item.group)}
              >
                {item.label}
              </Button>
            );
          }
          if (item.kind === 'accident') {
            return (
              <AccidentStripCard
                data={item.data}
                now={now}
                onOpen={() => setSelectedReportId(item.data.reportId)}
              />
            );
          }
          if (item.kind === 'recommended') {
            return <RecommendedCard cards={item.cards} now={now} onOpen={setSelectedReportId} />;
          }
          if (item.kind === 'body') {
            return (
              <BodyResultCard
                data={item.data}
                now={now}
                onOpen={(sub) =>
                  router.navigate({
                    pathname: '/water/[id]',
                    params: sub
                      ? { id: item.data.waterBodyId, sub }
                      : { id: item.data.waterBodyId },
                  })
                }
              />
            );
          }
          return (
            <PostCard
              data={item.data}
              now={now}
              onOpenReport={setSelectedReportId}
              onTryAgain={tryAgain}
              retrying={trying.includes(item.data.postId)}
            />
          );
        }}
        ListEmptyComponent={
          listStatus === 'LoadingFirstPage' ? (
            <YStack padding="4" alignItems="center">
              <Spinner color="primary" />
            </YStack>
          ) : (
            <Paragraph color="foregroundMuted" paddingHorizontal="1">
              {weatherActive && discovery?.available === false
                ? 'No weather data yet this season, so the weather filter cannot match any lake. It fills in once the region freezes.'
                : weatherActive
                  ? 'No lake matches that weather yet, and no matching reports on this page.'
                  : 'No reports yet. When skaters post from the map, the freshest reads across every lake show up here — newest first.'}
            </Paragraph>
          )
        }
        ListFooterComponent={
          // The list waiting for its heads, under a Recommended strip that keeps it from looking empty.
          // In groups it's the foot that asked that says so, if one did.
          (status === 'LoadingMore' && !groupItems.some((i) => i.kind === 'more' && i.loading)) ||
          (!headsKnown && listItems.length > 0) ? (
            <YStack padding="3" alignItems="center">
              <Spinner color="primary" />
            </YStack>
          ) : failed && groupItems.length === 0 && !isOfflineFallback ? (
            <YStack padding="3" alignItems="center">
              <Button size="sm" variant="outlined" onPress={() => loadMore(PAGE_SIZE)}>
                {POST_TRY_AGAIN}
              </Button>
            </YStack>
          ) : undefined
        }
      />

      {/* Report bottom-sheet — reuses the map's `ReportDetail`, which pushes map focus through
          `MapSelectionContext`; we mount a throwaway provider (no map on the feed, so it's inert). */}
      <BottomSheet
        ref={sheetRef}
        index={-1}
        snapPoints={['58%', '94%']}
        enablePanDownToClose
        onClose={() => setSelectedReportId(null)}
        backgroundStyle={{ backgroundColor: theme.surface?.val }}
        handleIndicatorStyle={{ backgroundColor: theme.foregroundMuted?.val }}
      >
        <BottomSheetScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
          {selectedReportId ? (
            <MapSelectionProvider>
              <ReportDetail
                reportId={selectedReportId}
                askedCm={
                  !isOfflineFallback && onFilteredCard(selectedReportId, results, recommendedIds)
                    ? asking.thicknessFloorCm
                    : undefined
                }
              />
            </MapSelectionProvider>
          ) : null}
        </BottomSheetScrollView>
      </BottomSheet>
    </SafeAreaView>
  );
}

/**
 * The labeled fallback (D63) — web's `PastSeasonNotice`, same words, same reason.
 *
 * Season-scoping the feed empties it on July 1 and leaves it empty until first ice, so the server
 * falls back to the newest season that has anything. What it must never do is fall back *silently*:
 * a February report under today's date, unlabelled, is the "tell the difference from opacity alone"
 * problem this phase exists to end.
 *
 * Derived from the cards because the paging flattens the pages and drops what else the page
 * carried. One season is served per read, so the first card answers for all of them.
 */
function PastSeasonNotice({
  results,
  now,
}: {
  results: readonly { latestSkateEndTime: number }[];
  now: number;
}) {
  const first = results[0];
  if (!first) return null;
  const season = seasonOf(first.latestSkateEndTime);
  if (season === seasonOf(now)) return null;
  return (
    <Text color="foregroundMuted" fontSize={13}>
      Nothing reported yet this season — showing the {formatSeason(season)} season, the last one
      anybody skated.
    </Text>
  );
}
