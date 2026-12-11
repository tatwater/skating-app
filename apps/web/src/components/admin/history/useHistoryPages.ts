import type { HistoryCursor, HistoryGroup } from '@skating/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import type { FunctionArgs, FunctionReference, FunctionReturnType } from 'convex/server';
import { createContext, useCallback, useEffect, useMemo, useState } from 'react';
import {
  isFailed,
  type Loadable,
  type ReadFailure,
  type ReadSpec,
  read,
  retryAll,
  useConsoleReads,
} from '../reads/consoleReads';
import { sayRefusal } from '../said';
import {
  filterArgs,
  filterOf,
  HISTORY_WORDS,
  type HistoryFilter,
  isFilterOn,
  NO_FILTER,
  validateHistorySearch,
  withFilter,
} from './historyFilter';

/**
 * **History's pages, wired** — the filter from the page's address and the reads it asks for. With no
 * filter and no *Older* pressed it is the page's own first read (`base`, read once for the whole page);
 * a filter reads its own first page; each *Older* reads the next page from where the last one ended
 * (the server's `next`), appended under the rows already drawn — which hold while it loads. A filter
 * changed starts over from the newest. A read that fails is a toast (*The history didn't load.*, with
 * *Try again*), besides the note in the list's place.
 */

type AnyQuery = FunctionReference<'query'>;

/** A page as the server answers it: rows under some name, whether more exist, where the next starts. */
interface PageShape {
  capped: boolean;
  next?: HistoryCursor | null;
}

/** What a History block draws its list from, once its pages are combined. */
export interface HistoryPagesView<Row> {
  rows: readonly Row[];
  capped: boolean;
}

export interface HistoryPages<Row> {
  filter: HistoryFilter;
  setFilter: (next: HistoryFilter) => void;
  on: boolean;
  /** The combined list; `undefined` while its first page loads; a failure, retried together. */
  view: Loadable<HistoryPagesView<Row>>;
  /** The unfiltered whole's count, when the page's own read was whole; `null` otherwise. */
  total: number | null;
  /** Read the next page; `null` when the list reached its end or is still on its way. */
  older: (() => void) | null;
  /** An *Older* page is on its way. */
  olderPending: boolean;
}

/** What a History block takes from its wiring, when the page passes one. */
export type HistoryControls<Row> = HistoryPages<Row> & {
  groups: readonly HistoryGroup[];
  /** The staff the Who row offers, and whether the machine has acted. */
  who: { people: readonly { id: string; name: string }[]; machine: boolean };
  /** The panel is open: the page may read who has acted only then. */
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
};

/** The Body console's History controls, where its route provides them. */
export const BodyHistoryControls = createContext<HistoryControls<unknown> | null>(null);
/** A person's History controls, where the person page provides them. */
export const PersonHistoryControls = createContext<HistoryControls<unknown> | null>(null);

/** The filter in the page's address, and the way to change it (replacing the entry, never piling up). */
export function useHistoryFilterUrl(groups: readonly string[]): {
  filter: HistoryFilter;
  setFilter: (next: HistoryFilter) => void;
} {
  const raw = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const params = useMemo(() => validateHistorySearch(raw, groups), [raw, groups]);
  const filter = useMemo(() => filterOf(params), [params]);
  const setFilter = useCallback(
    (next: HistoryFilter) =>
      void navigate({
        to: '.',
        search: (prev: Record<string, unknown>) => withFilter(prev, next),
        replace: true,
      } as never),
    [navigate],
  );
  return { filter, setFilter };
}

export function useHistoryPages<Q extends AnyQuery, Row>({
  query,
  args,
  base,
  rowsOf,
  filter,
  setFilter,
  now,
  timeZone,
  failedId,
}: {
  query: Q;
  /** The page's own arguments (its id, its limit); `null` when the viewer can't read History. */
  args: FunctionArgs<Q> | null;
  /** The page's own unfiltered first read, already asked. */
  base: Loadable<FunctionReturnType<Q>> | null;
  rowsOf: (page: NonNullable<FunctionReturnType<Q>>) => readonly Row[];
  filter: HistoryFilter;
  setFilter: (next: HistoryFilter) => void;
  /** The clock the filter's *last 30 days* and *this season* are read at (held, so a read keeps). */
  now: number;
  timeZone: string;
  /** The failure toast's id, so the same failure updates one toast in place. */
  failedId: string;
}): HistoryPages<Row> {
  const on = isFilterOn(filter);
  const narrowed = useMemo(
    () => (on ? filterArgs(filter, now, timeZone) : {}),
    [on, filter, now, timeZone],
  );
  const key = JSON.stringify(narrowed);
  const [paged, setPaged] = useState<{ key: string; cursors: HistoryCursor[] }>({
    key,
    cursors: [],
  });
  const cursors = paged.key === key ? paged.cursors : [];
  useEffect(() => {
    if (paged.key !== key) setPaged({ key, cursors: [] });
  }, [key, paged.key]);

  const specs = useMemo(() => {
    const out: Record<string, ReadSpec | null> = {};
    if (args === null) return out;
    out.first = on ? read(query, { ...args, ...narrowed } as FunctionArgs<Q>) : null;
    cursors.forEach((before, i) => {
      out[`p${i}`] = read(query, { ...args, ...narrowed, before } as FunctionArgs<Q>);
    });
    return out;
  }, [args, on, narrowed, cursors, query]);
  const reads = useConsoleReads(specs) as Record<string, Loadable<FunctionReturnType<Q>>>;

  const first: Loadable<FunctionReturnType<Q>> | null = on ? (reads.first ?? undefined) : base;
  const pages: Loadable<FunctionReturnType<Q>>[] =
    first === null ? [] : [first, ...cursors.map((_, i) => reads[`p${i}`])];
  const failures = pages.filter(isFailed) as ReadFailure[];
  const failure = failures.length === 0 ? null : retryAll(failures);

  // The failure said once in a toast, with *Try again* (the note in the list's place says it too).
  useEffect(() => {
    if (failure === null || failure.pending) return;
    sayRefusal({
      title: HISTORY_WORDS.failed,
      id: failedId,
      action: { label: HISTORY_WORDS.tryAgain, onAction: failure.retry },
    });
  }, [failure, failedId]);

  // The rows of every page that has landed, in order, up to the first still on its way.
  const rows: Row[] = [];
  let last: (PageShape & object) | null = null;
  let waiting = false;
  for (const page of pages) {
    if (page === undefined || isFailed(page) || page === null) {
      waiting = page === undefined;
      break;
    }
    rows.push(...rowsOf(page as NonNullable<FunctionReturnType<Q>>));
    last = page as unknown as PageShape;
  }
  const firstPage = pages[0];
  const view: Loadable<HistoryPagesView<Row>> =
    first === null
      ? undefined
      : failure !== null && rows.length === 0
        ? failure
        : firstPage === undefined
          ? undefined
          : { rows, capped: waiting || (last?.capped ?? false) };
  const baseValue = base === null || base === undefined || isFailed(base) ? null : base;
  const total =
    baseValue === null || (baseValue as unknown as PageShape).capped
      ? null
      : rowsOf(baseValue as NonNullable<FunctionReturnType<Q>>).length;
  const next = last?.next ?? null;
  const older =
    waiting || failure !== null || next === null || last === null
      ? null
      : () => setPaged({ key, cursors: [...cursors, next] });
  return {
    filter,
    setFilter,
    on,
    view,
    total,
    older,
    olderPending: waiting && cursors.length > 0,
  };
}

/** The default filter, for a page that holds none (a story, a test). */
export { NO_FILTER };
