import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { useRouter } from '@tanstack/react-router';
import { type RequestForQueries, useQueries } from 'convex/react';
import { useCallback, useMemo } from 'react';
import { useSignedInQueries } from '@/lib/signedInArgs';
import { useNewReportHref, withNewReport } from '../chrome';
import { overPageState, reportSheetLinkState } from './sheetHostModel';

/** What a page is about, as its address says it. */
type PageItem = { kind: 'water' | 'report' | 'hazard' | 'bounty'; id: string };

/** The lake or card a page shows: its own path, or the report open over Latest. */
export function pageItem(pathname: string, search: string): PageItem | null {
  const own = /^\/(water|report|hazard|bounty)\/([^/]+)\/?$/.exec(pathname);
  if (own !== null) return { kind: own[1] as PageItem['kind'], id: own[2] as string };
  if (!/^\/latest\/?$/.test(pathname)) return null;
  const report = new URLSearchParams(search).get('report');
  return report ? { kind: 'report', id: report } : null;
}

/** The card's own first read, so the client shares one subscription with the page under the bar. */
function itemQuery(item: PageItem | null): RequestForQueries[string] | null {
  switch (item?.kind) {
    case 'report':
      return { query: api.reports.get, args: { reportId: item.id as Id<'reports'> } };
    case 'hazard':
      return { query: api.hazards.get, args: { hazardId: item.id as Id<'hazards'> } };
    case 'bounty':
      return { query: api.bounties.getDetail, args: { bountyId: item.id as Id<'bounties'> } };
    default:
      return null;
  }
}

/** An answer, or nothing: `useQueries` hands an error back as a value. */
const answer = <T>(value: unknown): T | undefined =>
  value === undefined || value === null || value instanceof Error ? undefined : (value as T);

/**
 * The lake the page under the bar is about, or nothing: a page about no lake, one still loading, a
 * lake that's gone. Read with `useQueries`, whose errors are values: the bar is on every page, and a
 * mistyped address (an id Convex refuses) must not take the whole app down with it.
 */
export function usePageLakeId(pathname: string, search: string): string | undefined {
  const item = pageItem(pathname, search);
  const { kind, id } = item ?? {};
  const itemQueries = useMemo((): RequestForQueries => {
    const read = itemQuery(kind !== undefined && id !== undefined ? { kind, id } : null);
    return read === null ? {} : { item: read };
  }, [kind, id]);
  const read = answer<{ waterBodyId?: string; waterBody?: { _id: string } | null }>(
    useQueries(useSignedInQueries(itemQueries)).item,
  );
  const named = kind === 'water' ? id : (read?.waterBodyId ?? read?.waterBody?._id);
  // Through the lake's own read: a merged lake answers as the one it became, a hidden one not at all.
  const lakeQueries = useMemo(
    (): RequestForQueries =>
      named === undefined
        ? {}
        : {
            lake: {
              query: api.waterBodies.get,
              args: { waterBodyId: named as Id<'waterBodies'> },
            },
          },
    [named],
  );
  const lake = answer<{ available: boolean; body?: { _id: string } }>(
    useQueries(useSignedInQueries(lakeQueries)).lake,
  );
  return lake?.available ? lake.body?._id : undefined;
}

/**
 * Where the bars' New report goes from here: on a page about a lake the report starts on that lake,
 * as the lake page's own *Add a report* does; anywhere else it starts blank. A draft someone has
 * touched still wins over either (`restoreMatchesDoor`).
 */
export function useNewReportHere(pathname: string, search: string): string {
  const blank = useNewReportHref();
  const lakeId = usePageLakeId(pathname, search);
  // A page about a lake always has the sheet's host under it, so there's nothing to fall back from.
  return lakeId === undefined ? blank(pathname, search) : withNewReport(pathname, search, lakeId);
}

const pathOf = (href: string) => href.replace(/[?#].*$/, '');

/**
 * The sheet opened at `href`, over the page it's pressed on: closing it is the step back to that page as it
 * was (`overPageState`). At another page's address it closes to that one. `false` if it was open already: a
 * second press would be an entry more, to close all over again.
 */
export function useOpenReportSheet(): (href: string, state?: object) => boolean {
  const router = useRouter();
  return useCallback(
    (href: string, state: object = {}) => {
      const from = router.history.location;
      if (from.href === href) return false;
      const over = pathOf(from.href) === pathOf(href);
      router.history.push(href, over ? overPageState({ ...from.state, ...state }) : state);
      return true;
    },
    [router],
  );
}

/**
 * New report's door, for what records its own opening. From a page with no sheet host it opens over Explore,
 * and closes to that.
 */
export function useOpenNewReport(): (href: string) => boolean {
  const open = useOpenReportSheet();
  return useCallback((href: string) => open(href, reportSheetLinkState()), [open]);
}
