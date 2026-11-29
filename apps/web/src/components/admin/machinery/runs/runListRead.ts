import { api } from '@skating/convex/api';

import type { Loadable } from '../../reads/consoleReads';
import { read } from '../../reads/consoleReads';
import { type JoinedChain, joinChain, useJoinedPages } from '../../reads/joinChain';
import { type ChainedPages, useChainedPages } from '../../reads/useChainedPages';
import type { RunListPage, RunRowView } from '../machineryTypes';

/**
 * **A lane's run list, read** — the one way Corpus and Enrichment read their lists: core's two
 * pages (`machineryRuns.listPage`, `lane`), 25 a page, its cursor chain kept, each page asked on
 * Machinery's read clock (`readNow`, ten minutes: a run going late is a change in the clock, not in
 * any row, so the clock moving on re-asks each page where it stands; the rows' states are re-read
 * every second on the page's own tick, `../liveness`).
 *
 * Nothing is read without `machinery.read` (`canRead`).
 */

/** Runs a page: the read's own size (`machineryRuns.listPage` lists 25 a page). */
export const RUN_PAGE_SIZE = 25;

export type RunLane = 'corpus' | 'enrichment';

export type JoinedRuns = JoinedChain<RunListPage, RunRowView> & { indexed: boolean };

/** The chain's rows in order, each run once; indexed only while every page read says so. */
export function joinRuns(pages: readonly Loadable<RunListPage>[] | null): JoinedRuns {
  const joined = joinChain(
    pages,
    (page) => page.page,
    (row) => row.id,
  );
  return { ...joined, indexed: joined.read.every((p) => p.indexed) };
}

export function useRunList(
  lane: RunLane,
  canRead: boolean,
  readNow: number,
): { chain: ChainedPages<RunListPage>; joined: JoinedRuns } {
  const chain = useChainedPages<RunListPage>(
    canRead ? lane : '',
    canRead
      ? (link) =>
          read(api.machineryRuns.listPage, {
            lane,
            paginationOpts: {
              numItems: RUN_PAGE_SIZE,
              cursor: link.cursor,
              ...(link.end !== null && { endCursor: link.end }),
            },
            now: readNow,
          })
      : null,
  );
  const joined = useJoinedPages(canRead ? chain.pages : null, joinRuns);
  return { chain, joined };
}
