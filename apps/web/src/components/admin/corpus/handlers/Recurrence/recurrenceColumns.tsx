import { Badge } from '@/components/kit/badge';
import { SearchMark } from '@/components/kit/search-mark';

import type { CorpusRowView } from '../../corpusTypes';
import type { TaskCellProps, TaskColumn, WideTaskColumns } from '../../list/TaskTable';
import { COLUMN_HEADS, WIDE_COLUMN_HEADS } from '../../words/corpusWords';
import {
  type RecurrenceRow,
  recurrenceRowView,
  type WinterCell,
  winterCells,
} from './recurrenceModel';
import { RECURRENCE_WORDS } from './recurrenceWords';
import { WinterCellMark, WinterHead, WinterStrip } from './WinterStrip';

/**
 * **Recurrence's columns** (board 4.8, B01-7d) — two sets, by the list's width:
 *
 * - **Wide** ({@link recurrenceWideColumns}, the library's layout at the boards' 1440): the board's
 *   own table — the pattern (its lake and place, its type, pins and people, *Also a candidate*),
 *   then one column a winter of the window, each head the winter over November to March's letters
 *   (the winter the run computed in marked *Under way*), each cell that winter's pins as the strip
 *   draws them; then *Seen* (*3 / 4*) and *First reported* (the middle half of the first reports).
 * - **Narrow** ({@link RECURRENCE_COLUMNS}, a list narrower than the winters need — 420 on the
 *   narrowest three-column page): the pattern over its own strip, each winter written under its
 *   cell, then *Seen* over the first reports — never a sideways scroll.
 *
 * A read-only tab's row says what was decided of it; a decided row, who decided.
 */

/** The pattern's lines, the strip under them on a narrow list. */
function PatternCell({ view, row, q, strip }: TaskCellProps & { strip: boolean }) {
  if (row.lane !== 'recurrence') return null;
  const r = recurrenceRowView(row);
  return (
    <div data-slot="corpus-row-pattern" className="flex min-w-0 flex-col gap-(--space-1)">
      <span className="flex min-w-0 items-baseline gap-(--space-1_5)">
        {/* The place gives way first; a lake longer than the column wraps rather than run over. */}
        <span className="max-w-full shrink-0 break-words font-medium text-fg in-data-decided:text-fg2">
          <SearchMark text={r.lake} query={q} />
        </span>
        {r.place !== null && (
          <span className="min-w-0 shrink-[1000] truncate text-fg2">· {r.place}</span>
        )}
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-(--space-2) gap-y-(--space-1)">
        {/* A long type (*Spring / inlet-outlet current*) wraps at the pattern's least width. */}
        <span className="text-kick leading-snug font-semibold tracking-kick break-words text-bad uppercase">
          {r.kind}
        </span>
        <span className="font-(family-name:--family-mono) text-mono-sm whitespace-nowrap text-fg3">
          {r.pinsPeople}
        </span>
        {r.alsoCandidate && (
          <Badge variant="outline" data-slot="corpus-row-also">
            {RECURRENCE_WORDS.alsoCandidate}
          </Badge>
        )}
      </span>
      {strip && <WinterStrip cells={winterCells(row)} className="pt-(--space-1)" />}
      {r.status !== null && (
        <span data-slot="corpus-row-status" className="text-assist leading-list text-fg2">
          {r.status}
        </span>
      )}
      {view.decision !== null && (
        <span data-slot="corpus-row-decision" className="truncate text-assist text-fg3">
          {view.decision}
        </span>
      )}
    </div>
  );
}

/** The seen figure, for the eye in the mono step and for a reader in words. */
function SeenFigure({ row }: { row: RecurrenceRow }) {
  const r = recurrenceRowView(row);
  return (
    <>
      <span className="sr-only">{r.seenLabel}</span>
      <span
        aria-hidden="true"
        className="font-(family-name:--family-mono) text-mono-sm font-medium whitespace-nowrap text-fg"
      >
        {r.seen}
      </span>
    </>
  );
}

/** The narrow list's columns: the pattern over its strip, then *Seen* over the first reports. */
export const RECURRENCE_COLUMNS: readonly TaskColumn[] = [
  {
    head: COLUMN_HEADS.recurrence[0] ?? '',
    width: null,
    className: 'min-w-0 align-top',
    skeleton: { width: '11rem' },
    cell: (props) => <PatternCell {...props} strip />,
  },
  {
    head: COLUMN_HEADS.recurrence[1] ?? '',
    width: '5.25rem',
    align: 'end',
    className: 'align-top',
    skeleton: { width: '60%', className: 'ml-auto' },
    cell: ({ row }) => {
      if (row.lane !== 'recurrence') return null;
      const when = recurrenceRowView(row).when;
      return (
        <span data-slot="corpus-row-seen" className="flex flex-col items-end gap-(--space-1)">
          <SeenFigure row={row} />
          {when !== null && (
            <span className="text-end text-assist leading-list text-fg2">{when}</span>
          )}
        </span>
      );
    },
  },
];

/**
 * The wide table's widths, rem. A winter's column is the strip's 64 px cell and the cell's 10 px
 * rule; *Seen* holds *4 / 4* and its head; *First reported* two lines of *Late Jan to early Feb* and
 * the gutter. The pattern takes the rest, and needs at least {@link PATTERN_LEAST}: its lake whole and
 * its type over its pins (a long place gives way first).
 */
export const WIDE_WIDTHS = {
  winter: 4.625,
  seen: 4,
  first: 7.5,
  /** The pattern's least, its gutter and rule with it. */
  patternLeast: 13.5,
} as const;
const PATTERN_LEAST = WIDE_WIDTHS.patternLeast;

/** A window as a head names it: each winter, and whether it was under way when computed. */
const windowKey = (cells: readonly WinterCell[]) =>
  cells.map((c) => `${c.season}${c.underway ? '~' : ''}`).join(',');

/**
 * The rows' one window, oldest first, or `null` when they don't share one — a kept pattern's older
 * run, or the same winters computed once while the last ran and once after it ended (a run started
 * by hand for an older season): a head names its winter, and whether it was under way, for every row.
 */
export function sharedWinters(rows: readonly CorpusRowView[]): WinterCell[][] | null {
  const strips: WinterCell[][] = [];
  for (const row of rows) {
    if (row.lane !== 'recurrence') return null;
    strips.push(winterCells(row));
  }
  const [first] = strips;
  if (first === undefined) return null;
  const key = windowKey(first);
  return strips.every((s) => windowKey(s) === key) ? strips : null;
}

/** One winter's column: its head, and each row's cell for it. */
function winterColumn(season: number, label: string, underway: boolean): TaskColumn {
  return {
    head: <WinterHead label={label} underway={underway} />,
    width: `${WIDE_WIDTHS.winter}rem`,
    className: 'align-middle',
    skeleton: { width: '4rem', className: 'h-[1.375rem]' },
    cell: ({ row }) => {
      if (row.lane !== 'recurrence') return null;
      const cell = winterCells(row).find((c) => c.season === season);
      return cell === undefined ? null : <WinterCellMark cell={cell} />;
    },
  };
}

/**
 * **The wide table for these rows** — `null` with no rows (loading, empty: the narrow set's heads
 * stand) or rows whose windows differ (a kept pattern computed in an older run, on *Suppressed*,
 * *Promoted* or *Stale*: each row's strip then names its own winters).
 */
export function recurrenceWideColumns(rows: readonly CorpusRowView[]): WideTaskColumns | null {
  const strips = sharedWinters(rows);
  const first = strips?.[0];
  if (strips === null || first === undefined) return null;
  const heads = WIDE_COLUMN_HEADS.recurrence;
  const columns: TaskColumn[] = [
    {
      head: heads.pattern,
      width: null,
      className: 'min-w-0 align-top',
      skeleton: { width: '11rem' },
      cell: (props) => <PatternCell {...props} strip={false} />,
    },
    // Every row's winter is under way or none is (`sharedWinters`): the first row's says it.
    ...first.map((c) => winterColumn(c.season, c.label, c.underway)),
    {
      head: heads.seen,
      width: `${WIDE_WIDTHS.seen}rem`,
      align: 'end',
      className: 'align-middle',
      skeleton: { width: '60%', className: 'ml-auto' },
      cell: ({ row }) =>
        row.lane !== 'recurrence' ? null : (
          <span data-slot="corpus-row-seen" className="flex justify-end">
            <SeenFigure row={row} />
          </span>
        ),
    },
    {
      head: heads.first,
      headClassName: 'whitespace-normal leading-snug',
      width: `${WIDE_WIDTHS.first}rem`,
      className: 'align-middle',
      skeleton: { width: '70%' },
      cell: ({ row }) => {
        if (row.lane !== 'recurrence') return null;
        const when = recurrenceRowView(row).when;
        return (
          <span
            data-slot="corpus-row-first"
            className={
              when === null
                ? 'text-assist leading-list text-fg3'
                : 'text-assist leading-list text-fg2'
            }
          >
            {/* The heads aren't read (none sorts): the cell says what it is, as Seen's does. */}
            <span className="sr-only">{`${heads.first}: `}</span>
            {when ?? RECURRENCE_WORDS.notRecorded}
          </span>
        );
      },
    },
  ];
  return {
    columns,
    leastRem:
      PATTERN_LEAST + first.length * WIDE_WIDTHS.winter + WIDE_WIDTHS.seen + WIDE_WIDTHS.first,
  };
}
