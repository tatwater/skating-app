import { type ReactNode, type RefObject, useRef } from 'react';

import { Button } from '@/components/kit/button';
import { Note } from '@/components/kit/note';
import { SkeletonText } from '@/components/kit/skeleton';
import { isTextEntry } from '@/lib/keys';
import { cn } from '@/lib/utils';
import { InspectorProvider } from '../../inspector/inspectorContext';
import { useColumnsFit, usePaneFocus } from '../../shell/columnsFit';
import { zoneNote } from '../../shell/timeWords';
import { ZoneNote } from '../../shell/ZoneNote';
import type { RunRowModel } from '../runs/runRows';
import { BACK_TO_LIST } from '../words/machineryWords';
import * as W from './aerialWords';
import { BuildsList } from './BuildsList';

/** What the detail column holds. */
export type AerialDetail =
  | { kind: 'none' }
  | { kind: 'loading' }
  /** Said in a toast with *Try again* (D268); the pane stays empty. */
  | { kind: 'failed' }
  /** A `?run=` that isn't an aerial stage row here. */
  | { kind: 'missing' }
  | { kind: 'page'; node: ReactNode };

export type AerialPageProps = {
  sidebar: ReactNode;
  list: { rows: readonly RunRowModel[]; status: 'loading' | 'done' | 'failed'; more: boolean };
  selectedId: string | null;
  onOpen: (id: string, from: 'keys' | 'press') => void;
  onClose?: () => void;
  detail: AerialDetail;
  /** The detail frame's clock (its lock's time); the route's minute. */
  now: number;
  timeZone?: string;
  detailRef?: RefObject<HTMLElement | null>;
  className?: string;
};

/** The three columns' width tokens: below their sum, one pane at a time. */
const COLUMNS = ['--size-lanes', '--size-list', '--size-inspector'] as const;

/**
 * **Machinery › Summer aerial** (the founder's ruling: its own entry beside Imagery), laid out as
 * Corpus's runs page — the lanes, the builds (*Summer aerial · Newest first*) and the
 * detail, which holds the build page (`AerialBuildView`) the route hands it. The same keys: Tab
 * between columns, ↑↓ in the list, ⏎ opens a build and moves focus in, ⇧⏎ or Esc goes back. Below the
 * three columns' summed widths (the console's one narrow rule) the open build takes the page with
 * *Back to the list*.
 */
export function AerialPage({
  sidebar,
  list,
  selectedId,
  onOpen,
  onClose,
  detail,
  now,
  timeZone,
  detailRef,
  className,
}: AerialPageProps) {
  const page = useRef<HTMLDivElement>(null);
  const ownDetail = useRef<HTMLElement | null>(null);
  const pane = detailRef ?? ownDetail;
  const listBox = useRef<HTMLDivElement>(null);
  const narrow = !useColumnsFit(page, COLUMNS);
  const open = detail.kind !== 'none';
  const shown = !narrow ? 'all' : open ? 'detail' : 'list';
  const focusList = () => listBox.current?.focus();
  const panes = usePaneFocus({ page, shown, open, focusList, detailPane: 'detail' });
  const backToList = () => {
    if (narrow && onClose !== undefined) {
      panes.askBack();
      onClose();
      return;
    }
    focusList();
  };
  const empty = list.status === 'done' && list.rows.length === 0;

  return (
    <div
      ref={page}
      data-slot="machinery-aerial-page"
      data-narrow={narrow ? '' : undefined}
      {...panes.pageProps}
      className={cn(
        'h-full min-h-0 [--size-list:19.375rem]',
        narrow
          ? 'flex flex-col overflow-x-hidden'
          : 'grid grid-cols-[var(--size-lanes)_var(--size-list)_minmax(0,1fr)]',
        className,
      )}
    >
      <section
        data-pane="lanes"
        aria-label="Lanes"
        className={cn(
          'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
          narrow ? cn('shrink-0 border-b', open && 'hidden') : 'border-r',
        )}
      >
        {sidebar}
      </section>
      <section
        data-pane="middle"
        aria-label={W.BUILDS_LABEL}
        className={cn(
          'flex min-h-0 min-w-0 flex-col border-0 border-solid border-line',
          narrow ? cn('flex-1', open && 'hidden') : 'border-r',
        )}
      >
        <div
          data-slot="runs-head"
          className="flex min-w-0 shrink-0 flex-wrap items-end gap-x-(--space-3_5) gap-y-(--space-2) border-0 border-b border-solid border-line px-gutter pt-(--space-4) pb-(--space-3)"
        >
          <h1
            data-slot="page-word"
            className="m-0 text-disp leading-none font-semibold tracking-disp whitespace-nowrap text-fg uppercase"
          >
            {W.SUMMER_AERIAL}
          </h1>
          <span
            data-slot="runs-kicker"
            className="min-w-0 truncate pb-(--space-0_5) text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
          >
            {W.BUILDS_KICKER}
          </span>
          <ZoneNote className="shrink-0 overflow-visible pb-(--space-0_5)">
            {zoneNote(now, timeZone)}
          </ZoneNote>
        </div>
        <BuildsList
          rows={list.rows}
          status={list.status}
          more={list.more}
          selectedId={selectedId}
          onOpen={onOpen}
          listRef={listBox}
        />
      </section>
      <section
        ref={pane as RefObject<HTMLElement>}
        data-pane="detail"
        aria-label={W.BUILD_LABEL}
        tabIndex={-1}
        onKeyDown={(event) => {
          const back =
            !event.repeat && (event.key === 'Escape' || (event.key === 'Enter' && event.shiftKey));
          if (
            !back ||
            event.defaultPrevented ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey ||
            !event.currentTarget.contains(event.target as Node) ||
            isTextEntry(event.target as Element)
          ) {
            return;
          }
          event.preventDefault();
          backToList();
        }}
        className={cn(
          'relative flex min-h-0 min-w-0 flex-col overflow-hidden outline-none focus-visible:shadow-[inset_0_0_0_var(--stroke-hair)_var(--fg)]',
          shown === 'detail' ? 'flex-1' : shown === 'list' && 'hidden',
        )}
      >
        {narrow && open && onClose !== undefined && (
          <div
            data-slot="runs-back"
            className="flex shrink-0 border-0 border-b border-solid border-line px-gutter py-(--space-2)"
          >
            <Button size="xs" onClick={backToList}>
              {BACK_TO_LIST}
            </Button>
          </div>
        )}
        <InspectorProvider value={{ pane, decidedOnOpen: false, now, timeZone, narrow }}>
          <Detail detail={detail} empty={empty} />
        </InspectorProvider>
      </section>
    </div>
  );
}

function Detail({ detail, empty }: { detail: AerialDetail; empty: boolean }) {
  switch (detail.kind) {
    case 'none':
      // No build has ever reported: the list says what the entry is for, and this column is empty.
      return empty ? (
        <div data-slot="aerial-detail-empty" />
      ) : (
        <div
          data-slot="aerial-detail-none"
          className="flex flex-col gap-(--space-2) px-gutter pt-(--space-7)"
        >
          <p className="m-0 text-body leading-body font-medium text-fg1">{W.NOTHING_OPEN}</p>
          <p className="m-0 text-assist leading-list text-fg3">{W.NOTHING_OPEN_HINT}</p>
        </div>
      );
    case 'loading':
      return (
        <div
          data-slot="aerial-detail-loading"
          aria-busy="true"
          className="flex flex-col gap-(--space-3) px-gutter pt-(--space-4)"
        >
          <SkeletonText className="text-disp" width="40%" />
          <SkeletonText className="text-body" width="70%" />
        </div>
      );
    case 'failed':
      return <div data-slot="aerial-detail-error" />;
    case 'missing':
      return (
        <div className="px-gutter pt-(--space-4)">
          <Note data-slot="aerial-detail-missing">{W.RUN_MISSING}</Note>
        </div>
      );
    case 'page':
      return detail.node;
  }
}
