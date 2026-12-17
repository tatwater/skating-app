import { api } from '@skating/convex/api';
import { type Season, seasonOf } from '@skating/core';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { useMemo, useRef } from 'react';

import { useRole } from '@/lib/useRole';

import { laneCountsFrom } from '../../bodies/bodiesReads';
import { BODY_LANES } from '../../bodies/bodyLanes';
import { useFailureToast } from '../../machinery/crons/CronRunsDrawer';
import type { Count } from '../../overview/overviewModel';
import { isFailed, type Loadable, loaded, read, useConsoleReadSet } from '../../reads/consoleReads';
import { joinChain, useJoinedPages } from '../../reads/joinChain';
import { useChainedPages } from '../../reads/useChainedPages';
import { useMinuteNow } from '../../shell/presence';
import { taskLinkTarget, useLibraryCounts } from '../CorpusTaskRoute';
import { useCorpusSidebar } from '../useCorpusSidebar';
import { HazardMergeMap } from './HazardMergeMap';
import { HazardMergesView, type MergesInspectorState } from './HazardMergesView';
import type { MergeListData } from './MergesTable';
import type { MergePage, MergeView } from './mergesModel';
import {
  HAZARD_MERGES_LANE,
  type MergesQuery,
  mergesListKey,
  mergesSearchFor,
} from './mergesSearch';
import { MERGES_WORDS as W } from './mergesWords';
import { useMergeServer, useMergeWrites } from './useMergeWrites';

/**
 * **Hazard merges, wired** (Co2) — `BodiesRoute` draws it for `?lane=hazard-merges`, beside the one
 * Corpus sidebar. Its place is the URL (`mergesSearch`: the winter, the tab, the open merge); every
 * change of place is a navigation. Its reads, through the console's read layer, each behind
 * `corpus.read`:
 *
 * - **The list** (`hazardMerges.listPage`): the shared chain of cursor pages, newest first, each
 *   pinned to where it ended, so an unmerge on page one moves nothing on page two.
 * - **The count line** (`hazardMerges.seasonCount`): the season's merges, capped and said so.
 * - **The open merge** (`hazardMerges.item`): live, so a colleague's unmerge redraws it.
 * - **Its map** (`HazardMergeMap`): its own reads.
 *
 * A failed read is a toast with *Try again* (D268), and the place it would draw says so too. The
 * write is *Unmerge* (`useMergeWrites`), offered only with `corpus.preIce`.
 */
export function HazardMergesRoute({ query }: { query: MergesQuery }) {
  const navigate = useNavigate();
  const { can } = useRole();
  const now = useMinuteNow();
  const here = useRouterState({ select: (s) => s.location.href });
  const canRead = can('corpus.read');
  const current = seasonOf(now);
  const season: Season = query.season ?? current;
  const key = mergesListKey(query, current);
  const inspectorRef = useRef<HTMLElement | null>(null);

  const library = useLibraryCounts(now, can('body.read'));
  const { sidebar } = useCorpusSidebar({
    selected: HAZARD_MERGES_LANE,
    now,
    library: laneCountsFrom(library.counts, BODY_LANES),
    libraryReads: library.state === null ? [] : [library.state],
  });

  // ── The list ──
  const chain = useChainedPages<MergePage>(
    canRead ? key : '',
    canRead
      ? (link) =>
          read(api.hazardMerges.listPage, {
            season,
            state: query.tab ?? 'all',
            cursor: link.cursor,
            ...(link.end !== null && { endCursor: link.end }),
          })
      : null,
  );
  const joined = useJoinedPages(canRead ? chain.pages : null, joinMergePages);
  const listFailure = joined.failed
    ? { failed: true as const, pending: chain.retrying, retry: chain.retry }
    : null;
  useFailureToast(listFailure, W.listFailed, `merges-list:${key}`);
  const list: MergeListData = {
    status: joined.status,
    rows: joined.rows,
    pages: joined.pages,
    retryPending: chain.retrying,
  };

  // ── The count and the open merge ──
  const { reads, retry, pending } = useConsoleReadSet({
    count: canRead ? read(api.hazardMerges.seasonCount, { season }) : null,
    item:
      canRead && query.item !== null ? read(api.hazardMerges.item, { actionId: query.item }) : null,
  });
  const countRead = reads.count as Loadable<Count>;
  const itemRead = reads.item as Loadable<MergeView | null>;
  useFailureToast(
    isFailed(countRead) ? { ...countRead, pending } : null,
    W.countFailed,
    `merges-count:${season}`,
  );
  useFailureToast(
    isFailed(itemRead) ? { ...itemRead, pending } : null,
    W.itemFailed,
    `merges-item:${query.item ?? ''}`,
  );
  const inspector: MergesInspectorState =
    query.item === null
      ? { kind: 'none' }
      : isFailed(itemRead)
        ? { kind: 'failed', retry, retrying: pending }
        : itemRead === undefined
          ? { kind: 'loading' }
          : itemRead === null
            ? { kind: 'missing' }
            : { kind: 'item', view: itemRead };
  const view = inspector.kind === 'item' ? inspector.view : null;

  // ── The write ──
  const server = useMergeServer();
  const writes = useMergeWrites(view, current, server);

  // ── Navigation ──
  const go = (next: MergesQuery, replace = false) =>
    void navigate({
      to: '/admin/corpus',
      search: mergesSearchFor(next) as never,
      ...(replace && { replace: true }),
    });
  const linkFor = useMemo(() => (path: string) => <Link {...taskLinkTarget(path, here)} />, [here]);

  return (
    <HazardMergesView
      sidebar={sidebar}
      season={season}
      current={current}
      tab={query.tab}
      onSeasonChange={(s) => go({ season: s === current ? null : s, tab: query.tab, item: null })}
      onTabChange={(tab) => go({ ...query, tab, item: null })}
      count={loaded(countRead) ?? null}
      list={list}
      onLoadMore={chain.loadMore}
      {...(listFailure !== null && { onRetryList: chain.retry })}
      inspector={inspector}
      renderMap={(v) => <HazardMergeMap view={v} current={current} />}
      may={can('corpus.preIce')}
      onUnmerge={writes.unmerge}
      pending={writes.pending}
      onOpenItem={(actionId) => {
        go({ ...query, item: actionId }, query.item !== null);
        inspectorRef.current?.focus();
      }}
      onCloseItem={() => go({ ...query, item: null }, true)}
      now={now}
      linkFor={linkFor}
      inspectorRef={inspectorRef}
    />
  );
}

/** The chain's pages as one list, each merge once, with how many pages have landed. */
export function joinMergePages(pages: readonly Loadable<MergePage>[] | null): {
  status: MergeListData['status'];
  rows: MergeView[];
  pages: number;
  failed: boolean;
} {
  const {
    status,
    rows,
    read: landed,
    failed,
  } = joinChain(
    pages,
    (page) => page.rows,
    (row) => row.actionId,
  );
  return { status, rows, pages: landed.length, failed };
}
