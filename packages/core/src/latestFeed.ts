import { DRIVE_TIME_NO_HOME } from './driveTime';
import {
  type FeedCardData,
  type FeedSection,
  feedSectionForTime,
  feedSectionRank,
  groupFeedSections,
  type LeftOutReport,
  type PostCardData,
  withoutRecommended,
} from './feed';
import type { FeedFilters } from './feedFilters';
import {
  FILTER_GROUPS,
  type FilterGroup,
  filterGroupHeadings,
  postInGroup,
  warningsAmong,
  warningsBelow,
} from './filterGroups';
import { THICKNESS_BOX_UNIT } from './thicknessEntry';
import { thicknessFloorShown } from './thicknessShown';
import type { Units } from './units';
import { type BodyResultData, interleaveLatest, type LatestItem } from './weatherDiscovery';

/** One row of Latest: a Post, or a lake the weather filter matched (D165). */
export type LatestRow = LatestItem<PostCardData>;

/**
 * The most favorite Posts lifted per recency section (D292): what `posts.listFavoritePosts` returns
 * per section. Past it a favorite keeps its time slot and its star.
 */
export const FAVORITE_LIFT_PER_SECTION = 5;

/**
 * How long Latest holds loaded Posts back while the reads that decide its sections' heads (the
 * favorites, the matched lakes, the recommended strip) are still out (D292). Past it the list draws
 * with what it has, lifting nothing it doesn't know yet: a slow or lost read never hides the feed.
 */
export const LATEST_HEADS_WAIT_MS = 1500;

const rowTime = (row: LatestRow) =>
  row.kind === 'report' ? row.data.latestSkateEndTime : row.data.eventMs;
const rowKey = (row: LatestRow) =>
  row.kind === 'report' ? row.data.postId : `body:${row.data.waterBodyId}`;

const sectionRankAt = (t: number, now: number) => feedSectionRank(feedSectionForTime(t, now).key);

/** A Post shows a favorite member: what lifts it, after the recommended strip took its own. */
const showsFavorite = (post: PostCardData) => post.reports.some((r) => r.isFavorite === true);

export interface LatestFeedInput {
  /** The paginated feed (`posts.listFeed`), newest first. */
  posts: readonly PostCardData[];
  /**
   * The viewer's favorite Posts read up front (`posts.listFavoritePosts`), newest first: the only
   * Posts lifted to the top of their section. Empty for a list that promises newest first.
   */
  favorites: readonly PostCardData[];
  /** The lakes the weather filter matched (`weatherDiscovery.listBodyResults`), newest first. */
  bodies: readonly BodyResultData[];
  /** The pages are all read. */
  exhausted: boolean;
  now: number;
  /** Reports the recommended strip already shows (D50): out of the feed, so none shows twice. */
  recommendedIds: ReadonlySet<string>;
  /** Lift favorites at all. Off for a list whose line says "newest first" (search, one skater). */
  lift: boolean;
}

/**
 * Latest's sections, for web and mobile alike (D292): the paginated Posts with the matched lakes
 * slotted in by time (`interleaveLatest`), the recommended reports taken out, and the viewer's
 * favorites leading each recency section.
 *
 * **Only a favorite known before its section draws is lifted.** A favorite paged in later would
 * land at the top of a section the reader had already scrolled past, unseen, so the lifted set is
 * what the up-front read returned (`favorites`), each admitted once the scroll reaches its section
 * (the oldest loaded Post's section and every newer one). A favorite Post outside that set keeps
 * its time slot and its star. A matched lake is in the lake list from the start, so a favorite lake
 * is admitted the same way, ahead of the time floor that holds the other lakes back. A Post is
 * lifted only while a member it still shows is a favorite: one whose favorite member went to the
 * recommended strip is not.
 */
export function latestFeedSections(input: LatestFeedInput): FeedSection<LatestRow>[] {
  const { posts, favorites, bodies, exhausted, now, recommendedIds, lift } = input;
  const shown = withoutRecommended(posts, recommendedIds);
  // The matched lakes' time floor comes from the paginated Posts alone: a favorite admitted below
  // it must not let older lakes in ahead of the pages.
  const rows: LatestRow[] = interleaveLatest(shown, (p) => p.latestSkateEndTime, bodies, exhausted);
  const rankOf = (t: number) => sectionRankAt(t, now);
  const last = posts[posts.length - 1];
  const reached = exhausted
    ? Number.POSITIVE_INFINITY
    : last === undefined
      ? -1
      : rankOf(last.latestSkateEndTime);

  const lifted = new Set<string>();
  const leading = new Map<number, number>();
  if (lift) {
    const loaded = new Set(shown.map((p) => p.postId));
    const seenBodies = new Set(
      rows.flatMap((r) => (r.kind === 'body' ? [r.data.waterBodyId] : [])),
    );
    for (const fav of withoutRecommended(favorites, recommendedIds)) {
      // One whose favorite member is in the recommended strip is an ordinary Post now: it waits
      // for its page, in its time slot.
      const rank = rankOf(fav.latestSkateEndTime);
      if (!showsFavorite(fav) || rank > reached) continue;
      // The server read them in windows of 24 hours, and two of those can fall in one day.
      const before = leading.get(rank) ?? 0;
      if (before === FAVORITE_LIFT_PER_SECTION) continue;
      leading.set(rank, before + 1);
      lifted.add(fav.postId);
      if (!loaded.has(fav.postId)) rows.push({ kind: 'report', data: fav });
    }
    for (const body of bodies) {
      if (!body.isFavorite || seenBodies.has(body.waterBodyId)) continue;
      if (rankOf(body.eventMs) <= reached) rows.push({ kind: 'body', data: body });
    }
  }
  const time = rowTime;
  // Stable, so the interleave's order holds wherever times tie.
  rows.sort((a, b) => time(b) - time(a));
  return groupFeedSections(
    rows,
    time,
    now,
    (row) =>
      lift &&
      (row.kind === 'report'
        ? lifted.has(row.data.postId) && showsFavorite(row.data)
        : row.data.isFavorite),
  );
}

// ── What a thickness left out (D676) ────────────────────────────────────────────────────────────

/**
 * The filters as a list asks for them that will say which reports the thickness left out. It goes in with
 * the filters, since a server from before this reads past a filter it doesn't know and refuses an argument
 * it doesn't.
 */
export const askLeftOut = (filters: FeedFilters): FeedFilters & { countLeftOut?: true } =>
  filters.thicknessFloorCm ? { ...filters, countLeftOut: true } : filters;

export const asksLeftOut = (raw: unknown): boolean =>
  (raw as { countLeftOut?: unknown } | null | undefined)?.countLeftOut === true;

/**
 * What a page that was asked ends with. Convex's paging hook hands on a page's items and nothing else of
 * it, so they go as one: no post, with no reports, and {@link splitLeftOut} takes it out again. An app
 * that doesn't ask is never sent one.
 */
export const leftOutItem = (leftOut: LeftOutReport[]): PostCardData =>
  ({ postId: 'left-out', reports: [], leftOut }) as unknown as PostCardData;

/** The posts of some pages, and the reports they left out between them. */
export function splitLeftOut(items: PostCardData[]): {
  posts: PostCardData[];
  leftOut: LeftOutReport[];
} {
  const leftOut = items.flatMap((item) => item.leftOut ?? []);
  if (leftOut.length === 0) return { posts: items, leftOut };
  return { posts: items.filter((item) => item.leftOut === undefined), leftOut };
}

/**
 * *3 more reports are left out: no reading in them is known to reach 5 in. 2 of them have a warning: thin ice.*
 * `above` is what a strip over the list shows anyway, and `listed` whether the list has any to be *more* than.
 */
export function leftOutLine(
  leftOut: readonly LeftOutReport[],
  {
    filters,
    units,
    exhausted,
    listed,
    above,
  }: {
    filters: FeedFilters;
    units: Units;
    exhausted: boolean;
    listed: boolean;
    above: ReadonlySet<string>;
  },
): string | null {
  const out = leftOut.filter((r) => !above.has(r.reportId));
  const count = out.length;
  if (count === 0) return null;
  const one = count === 1;
  const figure = `${thicknessFloorShown(filters.thicknessFloorCm, units)} ${THICKNESS_BOX_UNIT[units].short}`;
  const among = warningsAmong(out);
  const warned = among?.warned.length ?? 0;
  const whose = one
    ? 'It has'
    : warned === count
      ? 'All of them have'
      : `${warned} of them ${warned === 1 ? 'has' : 'have'}`;
  return [
    `${count}${listed ? ' more' : ''} ${one ? 'report is' : 'reports are'} left out${exhausted ? '' : ' so far'}:`,
    // *Known to*: one of *at least 3 in* may well reach 5.
    `no reading in ${one ? 'it' : 'them'} is known to reach ${figure}.`,
    ...(among ? [`${whose} a warning: ${among.said}.`] : []),
  ].join(' ');
}

// ── In groups, under a filter a report can leave unanswered (D675) ──────────────────────────────

/** How far down a group is drawn: what was loaded when another group asked for more. */
export interface GroupStop {
  /** The oldest Post loaded then. */
  at: number;
  /** The rows loaded then, for the ones that share its time. */
  drawn: ReadonlySet<string>;
}
/** A group that isn't here draws everything loaded. */
export type GroupStops = Partial<Record<FilterGroup, GroupStop>>;

/**
 * Does every report here say which group it's in? A server from before groups says it of none, for the
 * minutes between a page going out and its server, and then the list is the one it always was: a report
 * isn't put under a heading on a guess.
 */
export const saysGroups = (posts: readonly PostCardData[]): boolean =>
  posts.every((post) => post.reports.every((report) => report.filterFit !== undefined));

/**
 * What's said under a drive time with no home to measure it from (D677). That these are from any distance
 * only where a report or a matched lake is there to show it: a drive time never leaves a favorite out.
 */
export const noHomeLine = (
  posts: readonly PostCardData[],
  bodies: readonly BodyResultData[] = [],
): string =>
  posts.some((post) => post.reports.some((report) => report.isFavorite !== true)) ||
  bodies.some((body) => !body.isFavorite)
    ? DRIVE_TIME_NO_HOME.overReports
    : DRIVE_TIME_NO_HOME.line;

export interface LatestGroup {
  key: FilterGroup;
  label: string;
  rows: LatestRow[];
  /** Its rows loaded since it stopped: behind its own *Show more*, never let in on their own. */
  held: LatestRow[];
}

/**
 * Latest under a filter some reports leave unanswered: one list for each of `filterGroupHeadings`, newest
 * first. Nothing is lifted (a favorite keeps its star and its time slot), and the recommended reports are
 * out as ever. A lake the weather matched gave no report at all, so it goes with what leaves the detail out.
 *
 * **The pages still come newest first, over every group at once**, so the next one can hold a report for a
 * group the reader is past. Each group therefore ends where it was when another asked for more
 * ({@link openGroup}), and what came since waits at its own foot: nothing is put in above what was read.
 */
export function latestFeedGroups(
  input: Pick<LatestFeedInput, 'posts' | 'bodies' | 'exhausted' | 'recommendedIds'> & {
    filters: FeedFilters;
    units: Units;
    stops: GroupStops;
  },
): LatestGroup[] {
  const rows = loadedRows(input);
  return filterGroupHeadings(input.filters, input.units).map(({ key, label }) => {
    const mine = rows.flatMap((row): LatestRow[] => {
      if (row.kind === 'body') return key === 'leavesOut' ? [row] : [];
      const post = postInGroup(row.data, key);
      return post ? [{ kind: 'report', data: post }] : [];
    });
    const stop = input.stops[key];
    const waits = (row: LatestRow) =>
      stop !== undefined && rowTime(row) <= stop.at && !stop.drawn.has(rowKey(row));
    return { key, label, rows: mine.filter((r) => !waits(r)), held: mine.filter(waits) };
  });
}

const loadedRows = ({
  posts,
  bodies,
  exhausted,
  recommendedIds,
}: Pick<LatestFeedInput, 'posts' | 'bodies' | 'exhausted' | 'recommendedIds'>): LatestRow[] =>
  interleaveLatest(
    withoutRecommended(posts, recommendedIds),
    (p) => p.latestSkateEndTime,
    bodies,
    exhausted,
  );

/**
 * The stops once `key` has asked for more: it draws everything loaded and whatever comes next, and every
 * other group still open ends at what is loaded now.
 */
export function openGroup(
  stops: GroupStops,
  key: FilterGroup,
  loaded: Pick<LatestFeedInput, 'posts' | 'bodies' | 'exhausted' | 'recommendedIds'>,
): GroupStops {
  const now: GroupStop = {
    at: loaded.posts[loaded.posts.length - 1]?.latestSkateEndTime ?? Number.POSITIVE_INFINITY,
    drawn: new Set(loadedRows(loaded).map(rowKey)),
  };
  const next: GroupStops = {};
  for (const group of FILTER_GROUPS) if (group !== key) next[group] = stops[group] ?? now;
  return next;
}

/**
 * What a *Load more* says, and what it says once the page it asked for had nothing for its list: a filter can
 * leave out a whole page, and a button that only came back would look as if the press was lost. It's said in
 * the button, so nothing below it moves.
 */
export const LOAD_MORE = 'Load more';
export const LOAD_MORE_NONE = 'No more found. Look further back';

/** A page asked for, and how many rows the list it was for had then: its group, or the whole `list`. */
export interface SoughtPage {
  /** The list as it was asked, filters and all: one page says nothing of another list. */
  list: string;
  for: FilterGroup | 'list';
  rows: number;
}

/** What the last page asked for had nothing for, once it's in and there's more to ask. Else `undefined`. */
export function cameUpEmpty(
  sought: SoughtPage | undefined,
  now: {
    list: string;
    canLoadMore: boolean;
    rowsFor: (of: FilterGroup | 'list') => number | undefined;
  },
): FilterGroup | 'list' | undefined {
  if (sought === undefined || sought.list !== now.list || !now.canLoadMore) return undefined;
  return now.rowsFor(sought.for) === sought.rows ? sought.for : undefined;
}

/** The reports of some rows, for what is said of them together. */
export const reportsIn = (rows: readonly LatestRow[]): FeedCardData[] =>
  rows.flatMap((row) => (row.kind === 'report' ? row.data.reports : []));

/**
 * What the groups warn of below the first one's own reports: in the later ones, then in what waits behind
 * any group's *Show more*, the first's too, where nothing else on the page would say it.
 */
export const warningsInGroups = (
  groups: readonly LatestGroup[],
): ReturnType<typeof warningsBelow> =>
  warningsBelow(
    [...groups.slice(1).map((g) => g.rows), ...groups.map((g) => g.held)].flatMap(reportsIn),
  );

// ── A post that didn't load (D705) ──────────────────────────────────────────────────────────────

/** Where the posts that came without their reports are, once the list is in groups: after the last. */
export const NOT_LOADED_HEADING = 'Didn’t load here';

/**
 * The posts that came without their reports, for a list in groups. Which heading is true of one, nobody knows,
 * so it's under none of the filters' (`postInGroup`), and the list ends with them.
 */
export const notLoadedPosts = (posts: readonly PostCardData[]): PostCardData[] =>
  posts.filter((post) => post.notLoaded !== undefined);

/**
 * Is this report read off a card of the filtered list, and so said as that card says it (D715)? One that a strip
 * over the list shows is on a card that was never asked about the filter.
 */
export const onFilteredCard = (
  reportId: string | null | undefined,
  posts: readonly PostCardData[],
  above: ReadonlySet<string>,
): boolean =>
  reportId != null &&
  !above.has(reportId) &&
  posts.some((post) => post.reports.some((report) => report.reportId === reportId));

/** Said over the groups: what's warned of there can't count these, and they're at the other end of the list. */
export const notLoadedLine = (count: number): string | null =>
  count === 0
    ? null
    : count === 1
      ? '1 post didn’t load here, so any warnings in it aren’t counted. It’s at the end of this list.'
      : `${count} posts didn’t load here, so any warnings in them aren’t counted. They’re at the end of this list.`;
