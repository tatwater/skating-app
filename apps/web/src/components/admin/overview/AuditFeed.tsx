import { createColumnHelper, metaHelper, tableFeatures, useTable } from '@tanstack/react-table';
import { type ComponentProps, createContext, type ReactNode, useContext } from 'react';

import { ScrollArea } from '@/components/kit/scroll-area';
import { Section } from '@/components/kit/section-slug';
import { DataTable, type TableColumnMeta } from '@/components/kit/table';
import { cn } from '@/lib/utils';

import type { FeedRow, FeedTarget } from './overviewData';
import { feedWhen } from './overviewModel';

/**
 * The audit feed: every action newest first — when, who, what, and to what. It fills whatever
 * height Home leaves it and scrolls inside; its section ends in the live mark.
 *
 * - **The machine is named too**: a row with no person is *system*, set in mono and the quiet ink,
 *   so a cron's work never reads as a colleague's.
 * - **A row opens its target** (`onOpenTarget`): the page that holds that thing's history. Without
 *   a handler, rows are plain text and never wash.
 */

const features = tableFeatures({ columnMeta: metaHelper<TableColumnMeta>() });
const helper = createColumnHelper<typeof features, FeedRow>();

/** One line, cut with an ellipsis where it runs out of room. */
const Cut = ({
  children,
  className,
  title,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
}) => (
  <span className={cn('block truncate', className)} title={title}>
    {children}
  </span>
);

/** What the person made the write through: " via seed-destinations", the name in the mono face. */
function Via({ name }: { name: string }) {
  return (
    <>
      {' via '}
      <span data-slot="feed-via" className="font-(family-name:--family-mono) text-mono-sm">
        {name}
      </span>
    </>
  );
}

/** The feed's clock, read by the *When* cells alone. */
const FeedNow = createContext(0);

function When({ at }: { at: number }) {
  return <Cut>{feedWhen(at, useContext(FeedNow))}</Cut>;
}

/**
 * Made once. A column's `cell` is mounted as a component, so columns rebuilt as the minute turns would
 * replace every cell, and a press under way at that moment would be lost with the node it began on.
 */
const COLUMNS = helper.columns([
  helper.accessor('at', {
    header: 'When',
    cell: (c) => <When at={c.getValue()} />,
    meta: { mono: true, width: '6.25rem', skeleton: '3rem' },
  }),
  helper.accessor('actor', {
    header: 'Actor',
    cell: (c) => {
      const actor = c.getValue();
      const via = c.row.original.via;
      return actor === null ? (
        <Cut className="font-(family-name:--family-mono) text-mono-sm text-fg3">system</Cut>
      ) : (
        // The column is narrow, so the line is often cut before " via …": the whole of it on hover.
        <Cut title={via !== undefined ? `${actor} via ${via}` : undefined}>
          {actor}
          {via !== undefined ? <Via name={via} /> : null}
        </Cut>
      );
    },
    meta: { width: '5.625rem', skeleton: '3.5rem' },
  }),
  helper.accessor('action', {
    header: 'Action',
    cell: (c) => <Cut>{c.getValue()}</Cut>,
    meta: { lead: true, width: '40%', skeleton: '8rem' },
  }),
  helper.accessor('target', {
    header: 'Target',
    cell: (c) => <Cut>{c.getValue().label}</Cut>,
    meta: { skeleton: '9rem' },
  }),
]);

type AuditFeedProps = Omit<ComponentProps<'section'>, 'title' | 'children'> & {
  /** Newest first; `undefined` while it loads. */
  rows: readonly FeedRow[] | undefined;
  now: number;
  /** The live mark at the section's end. */
  live?: ReactNode;
  /** Opens a row's target; without it, rows don't wash. */
  onOpenTarget?: (target: FeedTarget) => void;
};

export function AuditFeed({ rows, now, live, onOpenTarget, className, ...props }: AuditFeedProps) {
  const table = useTable({
    features,
    columns: COLUMNS,
    data: (rows ?? []) as FeedRow[],
    getRowId: (row) => row.id,
  });
  return (
    <Section
      title="Audit feed"
      end={live}
      data-slot="audit-feed"
      className={cn('min-h-0', className)}
      {...props}
    >
      <ScrollArea className="min-h-0 flex-1" gutter={false}>
        <FeedNow.Provider value={now}>
          <DataTable
            table={table}
            empty="Nothing done yet"
            loading={rows === undefined ? 8 : false}
            onRowClick={onOpenTarget ? (row) => onOpenTarget(row.original.target) : undefined}
            // The feed lines up with its section: no gutter cells.
            className="[&_td:first-child]:ps-0 [&_td:last-child]:pe-0 [&_th:first-child]:ps-0 [&_th:last-child]:pe-0"
            style={{ tableLayout: 'fixed' }}
          />
        </FeedNow.Provider>
      </ScrollArea>
    </Section>
  );
}
