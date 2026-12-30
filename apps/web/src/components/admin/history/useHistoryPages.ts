import { type HistoryCursor, type HistoryGroup, isOlderThan } from '@skating/core';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
  getFunctionName,
} from 'convex/server';
import { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
 *
 * **The pages stay contiguous while they are live.** Each page after the first starts where the page
 * before it ends *now*, not where it ended when *Older* was pressed: a row written meanwhile pushes
 * the first page's last row down, and the next page is re-read from the new edge, so that row is on
 * one page, never on none. While a page re-reads, its rows hold — minus any the page above now shows.
 * A *Who* the server couldn't read as anyone's (a hand-edited link) is dropped from the filter.
 *
 * **A page ends by weight, not by count.** The server stops a page before its read limit, so a page
 * of heavy rows is shorter than the limit asked, and a filter that spent its allowance finding
 * nothing answers an empty page — each still `capped`, with a `next`. Neither is the list's end nor
 * "nothing matches": the list stays capped (the foot says how many it shows) and *Older* reads on.
 */

type AnyQuery = FunctionReference<'query'>;

/** A page as the server answers it: rows under some name, whether more exist, where the next starts. */
interface PageShape {
  capped: boolean;
  next?: HistoryCursor | null;
  /** The *Who* asked for named no one, so the server read without it. */
  whoDropped?: true;
}

/** What a page's rows carry for History's order. */
interface OrderedRow {
  id: string;
  createdAt: number;
}

const sameCursor = (a: HistoryCursor | undefined, b: HistoryCursor | undefined) =>
  a?.at === b?.at && a?.id === b?.id;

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
  /**
   * The staff the Who row offers, and whether the machine has acted; `capped` when the read stopped
   * before everyone who has (the row says so).
   */
  who: {
    people: readonly { id: string; name: string; src?: string | null }[];
    machine: boolean;
    capped?: boolean;
  };
  /** The panel is open: the page may read who has acted only then. */
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
};

/** The Body console's History controls, where its route provides them. */
export const BodyHistoryControls = createContext<HistoryControls<unknown> | null>(null);
/** A person's History controls, where the person page provides them. */
export const PersonHistoryControls = createContext<HistoryControls<unknown> | null>(null);

/** A range still missing a day: held on the page, since the address keeps only a whole range. */
interface UnfinishedRange {
  from: string | null;
  to: string | null;
  /** The page it was begun on; another subject's page doesn't inherit it. */
  subject: string;
  /** The address's `hwhen` when it was begun: a Back or a link that changes it lets the range go. */
  under: string | undefined;
}

/**
 * The filter in the page's address, and the way to change it (replacing the entry, never piling up).
 * *A range* is the one choice the address can't hold half-made: until both its days are in, the
 * range lives here, on the page, and the address says *any time* — a range missing a day narrows
 * nothing — so the day fields stay open while the operator types into them.
 */
export function useHistoryFilterUrl(
  groups: readonly string[],
  subject = '',
): {
  filter: HistoryFilter;
  setFilter: (next: HistoryFilter) => void;
} {
  const raw = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const params = useMemo(() => validateHistorySearch(raw, groups), [raw, groups]);
  const [unfinished, setUnfinished] = useState<UnfinishedRange | null>(null);
  const filter = useMemo((): HistoryFilter => {
    const kept = filterOf(params);
    const held =
      unfinished !== null && unfinished.subject === subject && params.hwhen === unfinished.under;
    return held ? { ...kept, when: 'range', from: unfinished.from, to: unfinished.to } : kept;
  }, [params, unfinished, subject]);
  const setFilter = useCallback(
    (next: HistoryFilter) => {
      const half = next.when === 'range' && (next.from === null || next.to === null);
      setUnfinished(half ? { from: next.from, to: next.to, subject, under: undefined } : null);
      void navigate({
        to: '.',
        search: (prev: Record<string, unknown>) => withFilter(prev, next),
        replace: true,
      } as never);
    },
    [navigate, subject],
  );
  return { filter, setFilter };
}

export function useHistoryPages<Q extends AnyQuery, Row extends OrderedRow>({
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
  // The pages belong to one read of one subject under one filter: another body or person (a route
  // that keeps its hooks across ids) starts over from the newest, its cursors and held pages none.
  const key = JSON.stringify([getFunctionName(query), args, narrowed]);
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
  const landed = (page: Loadable<FunctionReturnType<Q>> | undefined) =>
    page === undefined || page === null || isFailed(page) ? null : (page as unknown as PageShape);

  // Each Older page's last answer, held while it re-reads from a moved edge (the filter's own).
  const held = useRef(new Map<number, { key: string; page: FunctionReturnType<Q> }>());
  useEffect(() => {
    cursors.forEach((_, i) => {
      const page = reads[`p${i}`];
      if (landed(page) !== null) held.current.set(i, { key, page: page as FunctionReturnType<Q> });
    });
  });

  // Every Older page starts where the page above it ends now: an edge that moved is followed, and
  // a page above that now reaches the end drops the pages under it.
  const edges = JSON.stringify(pages.map((page) => landed(page)?.next ?? null));
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the pages' edges, by value.
  useEffect(() => {
    if (paged.key !== key) return;
    const moved = [...cursors];
    for (let i = 0; i < moved.length; i++) {
      const above = landed(pages[i]);
      if (above === null) break;
      const edge = above.next ?? null;
      if (edge === null) {
        moved.length = i;
        for (const at of held.current.keys()) if (at >= i) held.current.delete(at);
        break;
      }
      if (!sameCursor(edge, moved[i])) moved[i] = edge;
    }
    if (moved.length !== cursors.length || moved.some((c, i) => !sameCursor(c, cursors[i]))) {
      setPaged({ key, cursors: moved });
    }
  }, [edges, key, paged.key]);

  // A *Who* that named no one is dropped from the address, once.
  const dropped = pages.some((page) => landed(page)?.whoDropped === true);
  useEffect(() => {
    if (dropped && filter.who !== null) setFilter({ ...filter, who: null });
  }, [dropped, filter, setFilter]);

  // The failure said once in a toast, with *Try again* (the note in the list's place says it too).
  useEffect(() => {
    if (failure === null || failure.pending) return;
    sayRefusal({
      title: HISTORY_WORDS.failed,
      id: failedId,
      action: { label: HISTORY_WORDS.tryAgain, onAction: failure.retry },
    });
  }, [failure, failedId]);

  // The rows of every page that has landed, in order, up to the first still on its way — a page
  // re-reading from a moved edge holding its last rows, less those now above that edge.
  const rows: Row[] = [];
  let last: (PageShape & object) | null = null;
  let waiting = false;
  let rereading = false;
  for (const [i, page] of pages.entries()) {
    const before = i === 0 ? undefined : cursors[i - 1];
    const hold = page === undefined && before !== undefined ? held.current.get(i - 1) : undefined;
    if (hold !== undefined && hold.key === key && landed(hold.page) !== null) {
      rereading = true;
      rows.push(
        ...rowsOf(hold.page as NonNullable<FunctionReturnType<Q>>).filter((r) =>
          isOlderThan({ at: r.createdAt, id: r.id }, before as HistoryCursor),
        ),
      );
      last = hold.page as unknown as PageShape;
      continue;
    }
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
    waiting || rereading || failure !== null || next === null || last === null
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
