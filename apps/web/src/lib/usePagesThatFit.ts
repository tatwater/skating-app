import * as Sentry from '@sentry/tanstackstart-react';
import {
  askAgain,
  askMore,
  askSmaller,
  firstAsk,
  lostItsPlace,
  type PageAnswers,
  type PageAsks,
  plainAskOf,
  readPages,
} from '@skating/core';
import {
  type PaginatedQueryArgs,
  type PaginatedQueryItem,
  type PaginatedQueryReference,
  useQueries,
} from 'convex/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { isConfigured } from './env';

export interface PagesThatFit<Item> {
  results: Item[];
  status: 'LoadingFirstPage' | 'CanLoadMore' | 'LoadingMore' | 'Exhausted';
  loadMore: (numItems: number) => void;
  /** Ask once more for a post that came without what's in it. */
  tryAgain: (postId: string) => void;
  /** The post being asked for again. */
  trying: string | undefined;
}

/** Every ask's number. Sent as the page's `id`, so asking again is a new read and not the last one's answer. */
let asked = 0;
const nextId = () => ++asked;

/**
 * `usePaginatedQuery` for a list of posts whose pages can be too much to read (D705): where that one throws,
 * which takes the whole page down, this asks for half as many, and half again, down to one. That one is then
 * asked for `plain`, without what's in it. What it got shows, and the rest is a *Load more* away. It throws
 * only when it has nothing at all to show. The query must take `plain`. What to ask for next is core's
 * (`feedPages.ts`); the phone app has this hook too, with its own way to report an error.
 */
export function usePagesThatFit<Query extends PaginatedQueryReference>(
  query: Query,
  args: PaginatedQueryArgs<Query> | 'skip',
  {
    initialNumItems,
    onStillRefused,
  }: {
    initialNumItems: number;
    /** A post a reader asked for again came back no better. */
    onStillRefused?: () => void;
  },
): PagesThatFit<PaginatedQueryItem<Query>> {
  const argsKey = JSON.stringify(args);
  const start = () => ({ argsKey, pages: firstAsk(nextId(), initialNumItems) });
  const [held, setHeld] = useState(start);
  let state = held;
  if (held.argsKey !== argsKey) {
    state = start();
    setHeld(state);
  }
  const { pages } = state;
  const change = useCallback(
    (next: (pages: PageAsks) => PageAsks) =>
      setHeld((prev) => (prev.argsKey === argsKey ? { argsKey, pages: next(prev.pages) } : prev)),
    [argsKey],
  );

  // `useQueries` hands a failed read back instead of throwing, and re-subscribes on a new object.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the arguments' content, not identity.
  const queries = useMemo(
    () =>
      args === 'skip'
        ? {}
        : Object.fromEntries(
            pages.asks.map(({ id, cursor, numItems, plain }) => [
              String(id),
              {
                query,
                args: {
                  ...(args as object),
                  ...(plain === true ? { plain } : {}),
                  paginationOpts: { id, cursor, numItems },
                },
              },
            ]),
          ),
    [pages.asks, argsKey],
  );
  const answers = useQueries(queries as Parameters<typeof useQueries>[0]) as PageAnswers;
  const { items, last, refused } = readPages(args === 'skip' ? [] : pages.asks, answers);

  const refusedId = refused?.ask.id ?? null;
  const again = refused?.ask.again !== undefined;
  const error = refused?.error ?? null;
  const stillRefused = useRef(onStillRefused);
  useEffect(() => {
    stillRefused.current = onStillRefused;
  });
  useEffect(() => {
    if (refusedId === null || pages.gaveUp) return;
    const lost = lostItsPlace(error);
    if (error !== null && !lost && isConfigured.sentry) Sentry.captureException(error);
    if (again) stillRefused.current?.();
    change((prev) =>
      lost ? firstAsk(nextId(), initialNumItems) : askSmaller(prev, refusedId, nextId()),
    );
  }, [refusedId, again, error, pages.gaveUp, change, initialNumItems]);

  // A page that's up and then can't be read again (it's live, and grows) stays up while a smaller one is
  // asked for, and so does the list around a post that's being tried again.
  const shown = useRef<{ argsKey: string; items: unknown[] }>({ argsKey, items });
  const settling = last === undefined && !pages.gaveUp;
  const kept =
    last === undefined &&
    shown.current.argsKey === argsKey &&
    shown.current.items.length > items.length
      ? shown.current.items
      : items;
  useEffect(() => {
    shown.current = { argsKey, items: kept };
  });

  if (pages.gaveUp && kept.length === 0 && error !== null) throw error;

  return {
    results: kept as PaginatedQueryItem<Query>[],
    status: settling
      ? kept.length === 0
        ? 'LoadingFirstPage'
        : 'LoadingMore'
      : last?.isDone === true
        ? 'Exhausted'
        : 'CanLoadMore',
    loadMore: (numItems) => {
      if (settling || last?.isDone === true) return;
      change((prev) => askMore(prev, last?.continueCursor ?? '', numItems, nextId()));
    },
    tryAgain: (postId) => {
      const plain = settling ? undefined : plainAskOf(pages.asks, answers, postId);
      if (plain !== undefined) change((prev) => askAgain(prev, plain.id, postId, nextId()));
    },
    trying: settling
      ? pages.asks.find((ask) => ask.again !== undefined && answers[String(ask.id)] === undefined)
          ?.again
      : undefined,
  };
}
