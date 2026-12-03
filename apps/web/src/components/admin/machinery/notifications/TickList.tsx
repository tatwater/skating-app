import { useEffect, useRef } from 'react';

import { Badge } from '@/components/kit/badge';
import { MiddleList, type MiddleListItem } from '@/components/kit/middle-list';
import { cn } from '@/lib/utils';

import type { CronRunsStatus } from '../crons/CronRunsView';
import type { TickDayView, TickRowView } from './notificationsModel';
import * as N from './notificationsWords';

/**
 * **To skaters — the flush's ticks** (board 6.6's list pane) on the kit's middle list: newest first,
 * each day under its divider (the viewer's clock), each row its channel tags (`PUSH` when tickets went
 * out, `EMAIL` when mail did, a dashed `DROPPED` when it only dropped), its kinds as its title
 * (*Digest, helpful, comment*), its counts beneath (*3 digests · 1 phone retired*; what never reported
 * back in amber), its time. **No person, lake or message on any row** (N2).
 *
 * Older ticks load as the list nears its end (25 a page, `machineryCrons.runsPage`): the end tab says
 * so, and says when every tick kept is in.
 */
export type TickListProps = {
  days: readonly TickDayView[] | undefined;
  status: CronRunsStatus;
  selected: string | null;
  onOpen: (id: string) => void;
  onLoadMore: () => void;
  className?: string;
};

function itemOf(row: TickRowView): MiddleListItem {
  return {
    id: row.id,
    title: row.title,
    chips:
      row.tags.length === 0 ? undefined : (
        <span data-slot="tick-tags" className="flex gap-(--space-1)">
          {row.tags.map((tag) => (
            <Badge
              key={tag}
              data-slot={`tag-${tag}`}
              variant="outline"
              tone={tag === 'dropped' ? 'dim' : 'default'}
            >
              {N.TAG[tag]}
            </Badge>
          ))}
        </span>
      ),
    sub: (
      <span data-slot="tick-sub" className={cn(row.quiet && row.trouble === null && 'text-fg3')}>
        {row.trouble !== null && (
          <>
            <span data-slot="tick-trouble" className="text-bad">
              {row.trouble}
            </span>
            {row.sub === '' ? '' : ' · '}
          </>
        )}
        {row.sub}
        {row.amber !== null && (
          <>
            {row.sub === '' ? '' : ' · '}
            <span data-slot="tick-amber" className="text-warn">
              {row.amber}
            </span>
          </>
        )}
      </span>
    ),
    meta: (
      <span
        data-slot="tick-time"
        className="font-(family-name:--family-mono) text-mono-sm whitespace-nowrap text-fg3"
      >
        {row.time}
      </span>
    ),
  };
}

/** How close to the list's end (in px) a scroll asks for the next page. */
const NEAR_END_PX = 240;

export function TickList({ days, status, selected, onOpen, onLoadMore, className }: TickListProps) {
  const box = useRef<HTMLDivElement>(null);
  const more = useRef(onLoadMore);
  more.current = onLoadMore;
  const wants = status === 'more';
  // The kit's list is its own scroll viewport: watch it, and ask for older ticks near its end.
  useEffect(() => {
    if (!wants) return;
    const list = box.current?.querySelector<HTMLElement>('[role="listbox"]');
    if (list == null) return;
    const check = () => {
      // A list not drawn (a phone's open tick hides it) measures 0 and would ask for every page.
      if (list.clientHeight === 0) return;
      if (list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_END_PX) more.current();
    };
    list.addEventListener('scroll', check, { passive: true });
    // A list too short to scroll asks at once: no scroll would ever come.
    check();
    return () => list.removeEventListener('scroll', check);
  }, [wants]);
  const end =
    status === 'done'
      ? N.ALL_LOADED
      : status === 'fetching'
        ? N.LOADING_OLDER
        : status === 'more'
          ? N.OLDER_ON_SCROLL
          : undefined;
  const empty = days !== undefined && days.length === 0;
  // A first page that failed (its toast said so) is no claim that nothing ran: nothing is drawn.
  if (status === 'error' && empty) {
    return (
      <div
        data-slot="tick-list"
        data-status={status}
        className={cn('flex min-h-0 flex-1 flex-col', className)}
      />
    );
  }
  return (
    <div
      ref={box}
      data-slot="tick-list"
      data-status={status}
      className={cn('flex min-h-0 flex-1 flex-col', className)}
    >
      <MiddleList
        label={N.LIST_LABEL}
        sections={(days ?? []).map((d) => ({
          id: d.id,
          label: d.label,
          items: d.rows.map(itemOf),
        }))}
        emptyLabel={N.NO_TICKS}
        {...(end !== undefined && !empty && { endLabel: end })}
        loading={days === undefined}
        selectedId={selected}
        onOpen={onOpen}
        className="flex-1"
      />
      {empty && (
        <p
          data-slot="no-ticks-hint"
          className="m-0 px-gutter pb-(--space-4) text-assist leading-list text-fg3"
        >
          {N.NO_TICKS_HINT}
        </p>
      )}
    </div>
  );
}
