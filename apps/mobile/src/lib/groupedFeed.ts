/**
 * Latest's groups (D675) as the rows of the phone's one `FlatList`: the grouping itself is core's
 * (`latestFeedGroups`), and this says what stands around each group and what its foot does. Nothing is
 * ever put in above what was read: what a later page brings for a group already passed waits at its foot.
 */
import type {
  BodyResultData,
  FilterGroup,
  GroupStops,
  LatestGroup,
  PostCardData,
} from '@skating/core';
import {
  LOAD_MORE,
  LOAD_MORE_NONE,
  NOT_LOADED_HEADING,
  openGroup,
  warningsInGroups,
} from '@skating/core';

export type GroupedItem =
  | { kind: 'warned'; key: string; line: string }
  | { kind: 'header'; key: string; label: string }
  /** `key`: a post whose lakes are in two groups is in the list twice. */
  | { kind: 'card'; key: string; data: PostCardData }
  | { kind: 'body'; data: BodyResultData }
  | { kind: 'none'; key: string; line: string }
  | {
      kind: 'more';
      key: string;
      group: FilterGroup;
      label: string;
      /** What the button is for, said whole to a screen reader. */
      spoken: string;
      loading: boolean;
      disabled: boolean;
      /** There's no more: the row stays, as tall as it was, and only says so. */
      end?: true;
    };

export interface GroupPaging {
  canLoadMore: boolean;
  loadingMore: boolean;
  /** The group that last asked for a page. */
  asked: FilterGroup | undefined;
  /** The group whose last page had nothing for it: its foot says so. */
  noneFor?: FilterGroup | 'list' | undefined;
}

/**
 * What's said over the first group: the warnings further down, what the thickness left out (`leftOutLine`),
 * and the posts that came without their reports (`notLoadedLine`). `null` with nothing to say.
 */
export function topLine(
  groups: readonly LatestGroup[],
  leftOut: string | null = null,
  notLoaded: string | null = null,
): string | null {
  return [warningsInGroups(groups)?.line, leftOut, notLoaded].filter(Boolean).join(' ') || null;
}

/**
 * The rows, or none at all with nothing loaded and nothing to say: the list's own empty line speaks then. `top` is the
 * line over them as it was, for a reader further down: one that came or grew there would push what they're
 * reading. Nothing else above them changes height either, so a foot with no more to load keeps its row.
 * `notLoaded`: the posts that came without their reports (D705), which are in no group, after the last.
 */
export function groupedItems(
  groups: readonly LatestGroup[],
  paging: GroupPaging,
  top: string | null = topLine(groups),
  notLoaded: readonly PostCardData[] = [],
): GroupedItem[] {
  const empty =
    notLoaded.length === 0 && groups.every((g) => g.rows.length === 0 && g.held.length === 0);
  if (groups.length === 0 || (empty && top === null)) return [];
  const { canLoadMore, loadingMore, asked, noneFor } = paging;
  return [
    ...(top !== null ? [{ kind: 'warned' as const, key: 'warned', line: top }] : []),
    ...groups.flatMap(({ key, label, rows, held }): GroupedItem[] => {
      const loading = loadingMore && asked === key;
      const more =
        held.length > 0 ? `Show ${held.length} more` : noneFor === key ? LOAD_MORE_NONE : LOAD_MORE;
      return [
        { kind: 'header', key: `header:${key}`, label },
        ...rows.map(
          (row): GroupedItem =>
            row.kind === 'report'
              ? { kind: 'card', key: `${key}:${row.data.postId}`, data: row.data }
              : { kind: 'body', data: row.data },
        ),
        ...(rows.length === 0
          ? [
              {
                kind: 'none' as const,
                key: `none:${key}`,
                line:
                  canLoadMore || loadingMore || held.length > 0
                    ? 'None in the reports loaded so far.'
                    : 'None.',
              },
            ]
          : []),
        ...(held.length > 0 || canLoadMore || loadingMore
          ? [
              {
                kind: 'more' as const,
                key: `more:${key}`,
                group: key,
                label: loading ? 'Loading…' : more,
                spoken: `${loading ? 'Loading' : more}: ${label}`,
                loading,
                // Another group's page is on its way: a press here would stop that one short of it.
                disabled: loadingMore,
              },
            ]
          : asked !== undefined
            ? [
                {
                  kind: 'more' as const,
                  key: `more:${key}`,
                  group: key,
                  label: rows.length > 0 ? 'That’s all of these' : '',
                  spoken: rows.length > 0 ? `That’s all of these: ${label}` : '',
                  loading: false,
                  disabled: true,
                  end: true as const,
                },
              ]
            : []),
      ];
    }),
    ...(notLoaded.length > 0
      ? [
          { kind: 'header' as const, key: 'header:not-loaded', label: NOT_LOADED_HEADING },
          ...notLoaded.map(
            (data): GroupedItem => ({ kind: 'card', key: `not-loaded:${data.postId}`, data }),
          ),
        ]
      : []),
  ];
}

/** The stops once a group's foot is pressed, and whether that takes another page. */
export function moreOfGroup(
  groups: readonly LatestGroup[],
  key: FilterGroup,
  stops: GroupStops,
  loaded: Parameters<typeof openGroup>[2],
): { stops: GroupStops; loadPage: boolean } {
  const waiting = groups.find((g) => g.key === key)?.held.length ?? 0;
  return { stops: openGroup(stops, key, loaded), loadPage: waiting === 0 };
}

/**
 * Somebody has begun to scroll a list whose next page is already on its way, asked for to fill a short first
 * one and so for no group. From here it's the last group's, as the end of the scroll asks for it: what it
 * brings for the others waits at their feet, and doesn't go in above the reader. `null` with no such page.
 */
export function readingBegan(
  groups: readonly LatestGroup[],
  { loadingMore, asked }: GroupPaging,
  loaded: Parameters<typeof openGroup>[2],
): { last: FilterGroup; stops: GroupStops } | null {
  const last = groups[groups.length - 1];
  if (last === undefined || !loadingMore || asked !== undefined) return null;
  return { last: last.key, stops: openGroup({}, last.key, loaded) };
}
