import { api } from '@skating/convex/api';
import { cloneElement, type ReactNode, useState } from 'react';

import { Button } from '@/components/kit/button';
import { Skeleton } from '@/components/kit/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { useRole } from '@/lib/useRole';
import { cn } from '@/lib/utils';
import { bodyConsoleHref } from '../../../body/frame/bodySearch';
import { isFailed, type Loadable, read, useConsoleReadSet } from '../../../reads/consoleReads';
import { useFailureToast } from '../../crons/CronRunsDrawer';
import type { LinkTo } from '../../health/healthParts';
import type { DormantEntryRow, DormantPageRead } from '../rolloversModel';
import type { ListFacts } from './seasonModel';
import * as W from './seasonWords';

/**
 * **The going-dormant list, whole, in stored pages** (the founder's V2 (c); W-B): every body the
 * walk made (or, dry, would make) dormant — its name, states, area and what it has — one stored page
 * at a time (`machineryRollovers.dormantPage({ runId, page })`), *Page N of N*, the URL's `page`.
 *
 * **Closed until asked.** The list starts closed (open at once only when the URL already names a
 * page past the first), so a season's detail reads no page until someone opens it, and an open list
 * reads exactly the one page shown — never a loop over pages. Pages hold up to 500 and fewer at each
 * continuation, so nothing here assumes a page's size.
 *
 * A page's read failure is a toast with *Try again*, and the table holds its box: never drawn as an
 * empty list. A page that comes back `null` was swept past its keep (or never written), and says so.
 */

/** A page's read, as the page view draws it. */
export type DormantState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  /** `null`: the run kept no such page (swept past its keep, or never written). */
  | { kind: 'view'; read: DormantPageRead };

/** What the open list hands its page. */
export type DormantPageArgs = {
  runId: string;
  page: number;
  pages: number;
  applied: boolean;
  onPage: (page: number) => void;
};

export type DormantListProps = {
  facts: ListFacts;
  /** The URL's page (0 the first). */
  page: number;
  onPage: (page: number) => void;
  linkTo: LinkTo;
  /**
   * The open list's page, drawn: the wired read (`DormantPageReader`) or a story's. Called only while
   * the list is open, so a closed list mounts no read.
   */
  renderPage: (args: DormantPageArgs) => ReactNode;
};

/** The list's section foot: its size, the open press, and (open) the page with its pager. */
export function DormantList({
  facts,
  page,
  onPage,
  linkTo,
  renderPage,
}: DormantListProps): ReactNode {
  const [open, setOpen] = useState(page > 0);
  const last = Math.max(0, facts.pages - 1);
  const shown = Math.min(Math.max(0, page), last);
  return (
    <div
      data-slot="dormant-list"
      data-open={open ? '' : undefined}
      className="flex flex-col gap-(--space-3)"
    >
      {facts.kind === 'pages' ? (
        <>
          <div className="flex flex-wrap items-center gap-x-(--space-3) gap-y-(--space-2)">
            <Button
              variant="outline"
              size="xs"
              data-slot="dormant-toggle"
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
            >
              {open ? W.HIDE_LIST : W.SHOW_LIST}
            </Button>
            <span
              data-slot="dormant-size"
              className="font-(family-name:--family-mono) text-mono-sm text-fg3"
            >
              {W.listSize(facts.dormant, facts.pages)}
            </span>
          </div>
          {open &&
            renderPage({
              runId: facts.runId,
              page: shown,
              pages: facts.pages,
              applied: facts.applied,
              onPage,
            })}
        </>
      ) : (
        <p data-slot="dormant-none" className="m-0 text-trim text-assist leading-list text-fg3">
          {facts.kind === 'empty'
            ? W.listEmpty(facts.applied)
            : facts.kind === 'soon'
              ? W.LIST_SOON
              : W.LIST_NONE_KEPT}
        </p>
      )}
      {(facts.why !== null || facts.dormantNowHref !== null) && facts.kind !== 'empty' && (
        <div className="flex flex-wrap items-start justify-between gap-x-(--space-4) gap-y-(--space-2)">
          <div className="flex min-w-0 flex-col gap-(--space-1)">
            {facts.kind === 'pages' && (
              <span
                data-slot="dormant-order"
                className="text-trim text-assist leading-list text-fg3"
              >
                {W.LIST_ORDER}
              </span>
            )}
            {facts.why !== null && (
              <span data-slot="dormant-why" className="text-trim text-assist leading-list text-fg3">
                {facts.why}
              </span>
            )}
          </div>
          {facts.dormantNowHref !== null && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="link"
                    size="xs"
                    data-slot="dormant-now"
                    nativeButton={false}
                    render={linkTo(facts.dormantNowHref)}
                  />
                }
              >
                {W.DORMANT_NOW}
              </TooltipTrigger>
              <TooltipContent title={W.DORMANT_NOW}>{W.DORMANT_NOW_WHAT}</TooltipContent>
            </Tooltip>
          )}
        </div>
      )}
    </div>
  );
}

/** The wired page: one `dormantPage` read for the page shown, its failure a toast with *Try again*. */
export function DormantPageReader({
  runId,
  page,
  pages,
  applied,
  onPage,
  linkTo,
}: {
  runId: string;
  page: number;
  pages: number;
  applied: boolean;
  onPage: (page: number) => void;
  linkTo: LinkTo;
}): ReactNode {
  const { can } = useRole();
  const canRead = can('machinery.read');
  const { reads } = useConsoleReadSet({
    page: canRead
      ? read(api.machineryRollovers.dormantPage, { runId: runId as never, page })
      : null,
  });
  const asked = reads.page as Loadable<DormantPageRead>;
  const failed = isFailed(asked);
  useFailureToast(failed ? asked : null, W.LIST_FAILED, W.LIST_FAILED_KEY);
  // A page answered for another page (the last one, while the next is on its way) is not current.
  const state: DormantState =
    failed || !canRead
      ? { kind: 'failed' }
      : asked === undefined || (asked !== null && (asked.page !== page || asked.runId !== runId))
        ? { kind: 'loading' }
        : { kind: 'view', read: asked };
  return (
    <DormantPageView
      state={state}
      page={page}
      pages={pages}
      applied={applied}
      onPage={onPage}
      linkTo={linkTo}
    />
  );
}

/** One page of the list and its pager, from its read's state. */
export function DormantPageView({
  state,
  page,
  pages: known,
  applied,
  onPage,
  linkTo,
}: {
  state: DormantState;
  page: number;
  /** The walk's page count; a page's own read may know more while the walk is still going. */
  pages: number;
  applied: boolean;
  onPage: (page: number) => void;
  linkTo: LinkTo;
}): ReactNode {
  if (state.kind === 'view' && state.read === null) {
    return (
      <p data-slot="dormant-swept" className="m-0 text-trim text-row leading-body text-fg2">
        {applied ? W.LIST_SWEPT_APPLIED : W.LIST_SWEPT_DRY}
      </p>
    );
  }
  const pages = Math.max(
    known,
    state.kind === 'view' && state.read !== null ? state.read.pages : 0,
  );
  return (
    <div data-slot="dormant-page" data-page={page} className="flex flex-col gap-(--space-3)">
      <div data-slot="dormant-scroll" className="-mx-(--gap-gutter) min-w-0 overflow-x-auto">
        {state.kind === 'view' && state.read !== null ? (
          <EntriesTable entries={state.read.entries} applied={applied} linkTo={linkTo} />
        ) : (
          <HeldTable failed={state.kind === 'failed'} applied={applied} />
        )}
      </div>
      <Pager page={page} pages={pages} onPage={onPage} />
    </div>
  );
}

function Head({ applied }: { applied: boolean }) {
  return (
    <TableHeader>
      <TableRow>
        <TableHead>{W.colName(applied)}</TableHead>
        <TableHead>{W.COL_STATE}</TableHead>
        <TableHead align="end">{W.COL_AREA}</TableHead>
        <TableHead className="pl-(--space-8)">{W.COL_HAS}</TableHead>
      </TableRow>
    </TableHeader>
  );
}

function EntriesTable({
  entries,
  applied,
  linkTo,
}: {
  entries: readonly DormantEntryRow[];
  applied: boolean;
  linkTo: LinkTo;
}) {
  return (
    <Table data-slot="dormant-table" className="min-w-[30rem]">
      <Head applied={applied} />
      <TableBody>
        {entries.map((e) => (
          <TableRow key={e.waterBodyId} data-slot="dormant-row" data-body={e.waterBodyId}>
            <TableCell lead className="max-w-[18rem] truncate">
              {cloneElement(linkTo(bodyConsoleHref(e.waterBodyId)), {
                'data-slot': 'dormant-name',
                className: 'text-fg no-underline hover:underline focus-visible:underline',
                children: e.name,
              } as never)}
            </TableCell>
            <TableCell className={cn(e.states.length === 0 && 'text-fg3')}>
              {e.states.length === 0 ? W.EMPTY : e.states.join(', ')}
            </TableCell>
            <TableCell align="end" mono className={cn(e.areaSqM === null && 'text-fg3')}>
              {e.areaSqM === null ? W.EMPTY : W.acresWords(e.areaSqM)}
            </TableCell>
            <TableCell className={cn('pl-(--space-8)', e.completeHave === null && 'text-fg3')}>
              {e.completeHave === null || e.completeOf === null
                ? W.EMPTY
                : W.hasWords(e.completeHave, e.completeOf)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** The page's box while its read is out, or after it failed (its toast said so): never rows of nothing. */
function HeldTable({ failed, applied }: { failed: boolean; applied: boolean }) {
  return (
    <div
      data-slot={failed ? 'dormant-held' : 'dormant-loading'}
      aria-busy={failed ? undefined : true}
      className="flex min-w-[30rem] flex-col"
    >
      <Table>
        <Head applied={applied} />
      </Table>
      {[0, 1, 2, 3, 4].map((i) => (
        <Skeleton
          key={i}
          className={cn('my-(--space-1_5) h-(--space-4)', failed && 'animate-none opacity-50')}
        />
      ))}
    </div>
  );
}

/** *Page N of N* with First · Previous · Next · Last. A kit candidate (no pager in the kit yet). */
function Pager({
  page,
  pages,
  onPage,
}: {
  page: number;
  pages: number;
  onPage: (p: number) => void;
}) {
  if (pages <= 1) {
    return (
      <span
        data-slot="dormant-pager"
        className="font-(family-name:--family-mono) text-mono-sm text-fg3"
      >
        {W.pageOf(1, Math.max(1, pages))}
      </span>
    );
  }
  const last = pages - 1;
  return (
    <nav
      data-slot="dormant-pager"
      aria-label={W.PAGER_LABEL}
      className="flex flex-wrap items-center gap-x-(--space-2) gap-y-(--space-2)"
    >
      <Button variant="outline" size="xs" disabled={page <= 0} onClick={() => onPage(0)}>
        {W.FIRST}
      </Button>
      <Button variant="outline" size="xs" disabled={page <= 0} onClick={() => onPage(page - 1)}>
        {W.PREVIOUS}
      </Button>
      <span
        data-slot="dormant-page-of"
        aria-live="polite"
        className="px-(--space-1) font-(family-name:--family-mono) text-mono-sm whitespace-nowrap text-fg2"
      >
        {W.pageOf(page + 1, pages)}
      </span>
      <Button variant="outline" size="xs" disabled={page >= last} onClick={() => onPage(page + 1)}>
        {W.NEXT}
      </Button>
      <Button variant="outline" size="xs" disabled={page >= last} onClick={() => onPage(last)}>
        {W.LAST}
      </Button>
    </nav>
  );
}
