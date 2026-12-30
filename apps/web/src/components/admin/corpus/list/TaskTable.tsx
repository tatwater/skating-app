import type { CorpusListOrder, CorpusTaskLane } from '@skating/core';
import {
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { Badge } from '@/components/kit/badge';
import { Button } from '@/components/kit/button';
import { ListEnd } from '@/components/kit/list-end';
import { PersonLockup } from '@/components/kit/person-lockup';
import { RetryNote } from '@/components/kit/retry-note';
import { SearchMark } from '@/components/kit/search-mark';
import { SkeletonText } from '@/components/kit/skeleton';
import { Table, TableCell, TableHead, TableRow } from '@/components/kit/table';
import { TableGroupRow } from '@/components/kit/table-group-row';
import { KEYS_PASS_THROUGH } from '@/lib/keys';
import { useLoadAhead } from '@/lib/loadAhead';
import { cn } from '@/lib/utils';

import type { CorpusRowView } from '../corpusTypes';
import { BAR_TICK } from '../handlers/Bays/baysModel';
import { ShareBar } from '../handlers/Bays/ShareBar';
import { KNOWN_FEATURE_COLUMNS } from '../handlers/Features/featureColumns';
import { lakeCell, mentionsShares, nameSub, quoted } from '../handlers/PlaceNames/placeNamesModel';
import { PLACE_NAME_WORDS } from '../handlers/PlaceNames/placeNameWords';
import { promotionCardView, seasonLineView } from '../handlers/Promotion/promotionModel';
import { PROMOTION_WORDS } from '../handlers/Promotion/promotionWords';
import { FittedSeasonLine } from '../handlers/Promotion/SeasonLine';
import {
  RECURRENCE_COLUMNS,
  recurrenceWideColumns,
} from '../handlers/Recurrence/recurrenceColumns';
import { refitRowView } from '../handlers/Refits/refitsModel';
import { REFIT_WORDS } from '../handlers/Refits/refitWords';
import { RefitThumb } from '../map/RefitThumb';
import { ShapeThumb } from '../map/ShapeThumb';
import {
  allOf,
  COLUMN_HEADS,
  LIST_FAILED,
  LOADING_MORE,
  MORE_TO_READ,
  READ_MORE,
  SEARCH_CAPPED,
  SORT_HEADS,
  TAIL_FAILED,
} from '../words/corpusWords';
import type { TaskListStatus } from './taskReads';
import {
  bayRowView,
  type MarkedName,
  type PairLine,
  pairRowView,
  type TaskRowView,
  taskRowView,
} from './taskRows';

/**
 * **A task lane's list** (boards 4.2, 4.3, the middle column): a real table — the lane's three
 * columns under their heads, rules unbroken — with the lane's open tasks in the server's order
 * (prominence first), then, once every open row is in, the end tab (*All 412*) and the decided tail
 * under its own group row. One grid, one tab stop (the cursor is `aria-activedescendant`), so ↑↓
 * run on from the open rows into the decided ones; Home and End jump; typing jumps by the row's
 * first name (G and ? pass to the console's keys unless a run is under way); ⏎ or Space, or a
 * press, opens the row. The search's text is marked in the names.
 *
 * - **Pages arrive as it scrolls** (`useLoadAhead`); where a scan's budget ends a page the list stops
 *   at *More to read* with *Read on*. A search is one bounded read with no next page: stopped at its
 *   bound, its end says more may match and to narrow it — never *All 50*, and no decided tail under
 *   a list that isn't all in.
 * - **States**: loading is skeleton rows; a failed page is said under the rows that stand, with
 *   *Try again* (the kit `RetryNote`, always mounted, so its words are announced); empty says so in
 *   the end tab. A failed tail is said under the list, never drawn as none decided.
 * - **Each lane's columns are its own** ({@link TASK_COLUMNS}, B01-7b): a head, a width and a cell
 *   each, as many as the board draws; the grid, the cursor, the end tab and the tail are the frame's.
 */

export type TaskListData = {
  status: TaskListStatus;
  rows: readonly CorpusRowView[];
  /** The server is still filing its stored tasks. */
  pending: boolean;
  retryPending?: boolean;
};

export type TaskTail = {
  title: string;
  rows: readonly CorpusRowView[];
  failure?: { retry: () => void; pending: boolean } | null;
};

export type TaskTableProps = {
  lane: CorpusTaskLane;
  /** The grid's accessible name (the lane). */
  label: string;
  list: TaskListData;
  /** What an empty open list's end says. */
  emptyWords: string;
  tail?: TaskTail | null;
  selectedId: string | null;
  /** The search, marked in the names. */
  q: string;
  /** The clock a decided row's age is read against. */
  now: number;
  onOpen: (id: string) => void;
  onLoadMore?: () => void;
  onRetry?: () => void;
  /** No pages asked while the list is out of sight (narrow, a task open). */
  paused?: boolean;
  /**
   * The list's order, on a lane whose server sorts both ways (Place names, B01-7c): its sortable
   * column's head becomes a button that turns it. Absent, every head is a plain word.
   */
  order?: { value: CorpusListOrder; onChange: (next: CorpusListOrder) => void };
  gridRef?: Ref<HTMLTableElement>;
  className?: string;
};

const TYPE_AHEAD_MS = 500;

/** What a cell is handed: the frame's view of the row, the server's row (its lane's own facts), the search. */
export type TaskCellProps = { view: TaskRowView; row: CorpusRowView; q: string };

/** One column of a lane's list: its head, its width, its cell, and its bar while the list loads. */
export type TaskColumn = {
  /** Its words — or, for a wide table's computed column (a winter's), what its head draws. */
  head: ReactNode;
  /** The head's own classes (a head that wraps). */
  headClassName?: string;
  /** A fixed width; `null` takes the rest (one column a lane does). */
  width: string | null;
  /** `end` right-aligns the column and its head (counts, acres). */
  align?: 'end';
  /** The mono step with tabular figures (counts, acres). */
  mono?: boolean;
  /** The cell's own classes (`align-top` and the like). */
  className: string;
  /** The skeleton bar's width while the list loads, and its classes. */
  skeleton: { width: string; className?: string };
  /**
   * The column the list's order sorts by, its head a sort button when the table is handed an
   * `order`. Only a lane whose server sorts both ways has one (Place names' *Mentions*): every other
   * lane's order is fixed, and its heads draw no arrow.
   */
  sortable?: true;
  cell: (props: TaskCellProps) => ReactNode;
};

/** The names cell (4.2, 4.3): the names, where, the consequence and the decision, a line each. */
function namesColumn(head: string): TaskColumn {
  return {
    head,
    width: null,
    className: 'min-w-0 align-top',
    skeleton: { width: '9rem' },
    cell: ({ view: row, q }) => (
      <div data-slot="corpus-row-names" className="flex min-w-0 flex-col gap-(--space-0_5)">
        {row.names.map((name, i) => (
          // A name wraps rather than lose its end: the console's column is narrower than the
          // board's, and a cut name can't be told from another.
          <span
            key={name.text}
            className={cn('break-words', i === 0 ? 'font-medium text-fg' : 'text-fg2')}
          >
            <Name name={name} q={q} />
          </span>
        ))}
        {row.place !== '' && (
          <span className="break-words text-assist leading-list text-fg3">{row.place}</span>
        )}
        {row.consequence !== null && (
          <span
            data-slot="corpus-row-consequence"
            className="break-words text-assist leading-list text-fg2 in-data-selected:text-fg"
          >
            {row.consequence}
          </span>
        )}
        {row.decision !== null && (
          <span data-slot="corpus-row-decision" className="truncate text-assist text-fg3">
            {row.decision}
          </span>
        )}
      </div>
    ),
  };
}

/** The middle cell (4.2, 4.3): the kind, or each catalog's class after its tag. */
function middleColumn(head: string, width: string): TaskColumn {
  return {
    head,
    width,
    className: 'align-top',
    skeleton: { width: '60%' },
    cell: ({ view: row }) => (
      <div data-slot="corpus-row-middle" className="flex min-w-0 flex-col gap-(--space-0_5)">
        {row.middle.map((line) => (
          <span key={`${line.tag}:${line.text}`} className="flex min-w-0 items-baseline">
            {line.tag !== null && (
              <span
                data-slot="corpus-row-tag"
                className="w-(--space-8) shrink-0 font-(family-name:--family-mono) text-kick tracking-kick text-fg3 uppercase"
              >
                {line.tag}
              </span>
            )}
            <span className="truncate text-assist text-fg2">{line.text}</span>
          </span>
        ))}
      </div>
    ),
  };
}

/** The acres cell, right-aligned in the mono step. */
function acresColumn(head: string, width: string): TaskColumn {
  return {
    head,
    width,
    align: 'end',
    mono: true,
    className: 'align-top',
    skeleton: { width: '60%', className: 'ml-auto' },
    cell: ({ view: row }) => row.acres,
  };
}

/** 7a's three columns under a lane's heads: the names, the middle (at `middle` wide), the acres. */
function frameColumns(lane: CorpusTaskLane, middle: string, acres: string): readonly TaskColumn[] {
  const [names = '', kind = '', area = ''] = COLUMN_HEADS[lane];
  return [namesColumn(names), middleColumn(kind, middle), acresColumn(area, acres)];
}

/** A cell's first-line name, the search marked (A's set in the bright ink, as the board's `b`). */
const nameText = (text: string, q: string, lead: boolean) => (
  <span className={cn('truncate', lead ? 'font-medium text-fg' : 'text-fg2')}>
    <SearchMark text={text} query={q} />
  </span>
);

/** A side of a pair on one line: its name, where, its catalog's tag (4.1's `.ent`). */
function PairSideLine({ line, q, lead }: { line: PairLine; q: string; lead: boolean }) {
  return (
    <span data-slot="corpus-pair-side" className="flex min-w-0 items-baseline gap-(--space-1_5)">
      {nameText(line.name, q, lead)}
      {line.place !== '' && (
        // Where gives way first: a cut place is still a place; a cut name can't be told apart.
        <span className="min-w-0 shrink-[1000] truncate text-assist text-fg3">· {line.place}</span>
      )}
      {line.tag !== null && (
        <span
          data-slot="corpus-row-tag"
          className="ms-auto shrink-0 ps-(--space-1) font-(family-name:--family-mono) text-kick tracking-kick text-fg3 uppercase"
        >
          {line.tag}
        </span>
      )}
    </span>
  );
}

/**
 * Two of a pair's lines high (and the gap between them): where a cell beside the pair centers what it
 * holds, the pill. Inline: a class's arbitrary value would read the token's `_` as a space.
 */
const TWO_LINES = { height: 'calc(2lh + var(--space-0_5))' } as const;

/**
 * **Duplicates' columns** (4.1), at the lane's 448: the board's first four — the tab's pill, the pair
 * (A over B, each with where and its catalog), the overlap, each side's acres — two lines a row as the
 * board draws them. Its *What differs* and *Attached* columns don't fit beside them: they share one
 * line under the pair (what differs, then each side's reports), drawn only where there is something.
 */
const PAIR_COLUMNS: readonly TaskColumn[] = [
  {
    head: COLUMN_HEADS.duplicates[0] ?? '',
    width: '4.75rem',
    className: 'align-top',
    skeleton: { width: '70%' },
    cell: ({ row }) => {
      if (row.lane !== 'duplicates') return null;
      const pill = pairRowView(row).pill;
      return (
        <span className="flex items-center" style={TWO_LINES}>
          {pill !== null && (
            <Badge
              variant="outline"
              tone={pill.lit ? 'lit' : 'default'}
              data-slot="corpus-row-pill"
            >
              {pill.word}
            </Badge>
          )}
        </span>
      );
    },
  },
  {
    head: COLUMN_HEADS.duplicates[1] ?? '',
    width: null,
    className: 'min-w-0 align-top',
    skeleton: { width: '11rem' },
    cell: ({ view, row, q }) => {
      if (row.lane !== 'duplicates') return null;
      const pair = pairRowView(row);
      const under = [pair.differs, pair.reports].filter((p): p is string => p !== null && p !== '');
      return (
        <div data-slot="corpus-row-pair" className="flex min-w-0 flex-col gap-(--space-0_5)">
          <PairSideLine line={pair.a} q={q} lead />
          {pair.b !== null ? (
            <PairSideLine line={pair.b} q={q} lead={false} />
          ) : (
            <span className="truncate text-assist text-fg3">{pair.lone}</span>
          )}
          {under.length > 0 && (
            <span
              data-slot="corpus-row-differs"
              className="truncate text-assist text-fg2 in-data-selected:text-fg1"
            >
              {under.join(' · ')}
            </span>
          )}
          {view.decision !== null && (
            <span data-slot="corpus-row-decision" className="truncate text-assist text-fg3">
              {view.decision}
            </span>
          )}
        </div>
      );
    },
  },
  {
    head: COLUMN_HEADS.duplicates[2] ?? '',
    width: '4rem',
    align: 'end',
    mono: true,
    className: 'align-top',
    skeleton: { width: '60%', className: 'ml-auto' },
    cell: ({ row }) =>
      row.lane !== 'duplicates' ? null : (
        <span data-slot="corpus-row-overlap">{pairRowView(row).overlap ?? '—'}</span>
      ),
  },
  {
    head: COLUMN_HEADS.duplicates[3] ?? '',
    width: '4.25rem',
    align: 'end',
    mono: true,
    className: 'align-top',
    skeleton: { width: '60%', className: 'ml-auto' },
    cell: ({ row }) => {
      if (row.lane !== 'duplicates') return null;
      const [a, b] = pairRowView(row).acres;
      return (
        <span data-slot="corpus-row-acres" className="flex flex-col gap-(--space-0_5)">
          <span>{a ?? '—'}</span>
          {row.b !== null && <span>{b ?? '—'}</span>}
        </span>
      );
    },
  },
];

/** **Orphan bays' columns** (4.5): the bay and where, the body holding the most of it, the acres. */
const BAY_COLUMNS: readonly TaskColumn[] = [
  namesColumn(COLUMN_HEADS.orphanBays[0] ?? ''),
  {
    head: COLUMN_HEADS.orphanBays[1] ?? '',
    width: '10.5rem',
    className: 'align-top',
    skeleton: { width: '70%' },
    cell: ({ row }) => {
      if (row.lane !== 'orphanBays') return null;
      const held = bayRowView(row);
      if (held.kind === 'none') {
        return (
          <span data-slot="corpus-row-held" className="text-assist text-fg3">
            {held.words}
          </span>
        );
      }
      if (held.kind === 'touching') {
        return (
          <span
            data-slot="corpus-row-held"
            className="flex min-w-0 items-baseline gap-(--space-1_5)"
          >
            <span className="truncate text-fg2 in-data-selected:text-fg1">{held.name}</span>
            <span className="shrink-0 text-assist text-fg3">· {held.words}</span>
          </span>
        );
      }
      return (
        <span data-slot="corpus-row-held" className="flex min-w-0 flex-col gap-(--space-1_5)">
          <span className="truncate text-fg2 in-data-selected:text-fg1">{held.name}</span>
          <span className="flex items-center gap-(--space-2_5)">
            <ShareBar
              share={held.share}
              threshold={BAR_TICK}
              label={`${held.name} · ${held.words}`}
            />
            <span className="font-(family-name:--family-mono) text-mono-sm whitespace-nowrap text-fg2 in-data-selected:text-fg">
              {held.words}
            </span>
          </span>
        </span>
      );
    },
  },
  acresColumn(COLUMN_HEADS.orphanBays[2] ?? '', '5.25rem'),
];

/**
 * **Chord re-fits' columns** (4.6): the bay's thumbnail (both outlines and their mouths, the board's
 * 76 × 60), what the campaign did — the chip, the bay over its lake, the figures and the cause, or on a
 * decided row the decision's words and who made it — and the age. The board draws no heads; the
 * frame's are quiet words (the thumbnail's none).
 */
const REFIT_COLUMNS: readonly TaskColumn[] = [
  {
    head: COLUMN_HEADS.chordRefits[0] ?? '',
    width: '6rem',
    className: 'align-top',
    skeleton: { width: '4.75rem', className: 'h-[3.75rem]' },
    cell: ({ row }) =>
      row.lane !== 'chordRefits' ? null : (
        <RefitThumb
          drawn={row.drawn}
          refit={row.refit}
          chords={row.chords}
          label={REFIT_WORDS.thumb(row.bay.name)}
        />
      ),
  },
  {
    head: COLUMN_HEADS.chordRefits[1] ?? '',
    width: null,
    className: 'min-w-0 align-top',
    skeleton: { width: '11rem' },
    cell: ({ row, q }) => {
      if (row.lane !== 'chordRefits') return null;
      const r = refitRowView(row);
      return (
        <div data-slot="corpus-row-refit" className="flex min-w-0 flex-col gap-(--space-1)">
          <span className="flex">
            <Badge variant="outline" tone={r.chip.tone} data-slot="corpus-row-chip">
              {r.chip.word}
            </Badge>
          </span>
          <span className="flex min-w-0 items-baseline gap-(--space-1_5)">
            <span className="shrink-0 font-medium text-fg in-data-decided:text-fg2">
              <SearchMark text={r.bay} query={q} />
            </span>
            <span className="min-w-0 shrink-[1000] truncate text-fg2">
              · <SearchMark text={r.lake} query={q} />
            </span>
          </span>
          {r.line !== null && (
            <span
              data-slot="corpus-row-line"
              className="break-words text-assist leading-list text-fg2 in-data-selected:text-fg1"
            >
              {r.line}
            </span>
          )}
          {r.by !== null && (
            <span data-slot="corpus-row-by" className="flex">
              <PersonLockup name={r.by} src={r.bySrc} size="sm" />
            </span>
          )}
        </div>
      );
    },
  },
  {
    head: COLUMN_HEADS.chordRefits[2] ?? '',
    width: '3.5rem',
    align: 'end',
    mono: true,
    className: 'align-top',
    skeleton: { width: '60%', className: 'ml-auto' },
    cell: ({ view }) => <span data-slot="corpus-row-age">{view.age}</span>,
  },
];

/**
 * **Place names' columns** (4.7): the name in quotes over its states and other spellings; its
 * mentions, a bar (every email, the skated ones brighter) over the counts; and its lake — what it is
 * on and who set it, or what it waits for (*Pick a lake*, amber), or a decided tab's outcome.
 */
const PLACE_NAME_COLUMNS: readonly TaskColumn[] = [
  {
    head: COLUMN_HEADS.placeNames[0] ?? '',
    width: null,
    className: 'min-w-0 align-top',
    skeleton: { width: '8rem' },
    cell: ({ row, q }) =>
      row.lane !== 'placeNames' ? null : (
        <div data-slot="corpus-row-place-name" className="flex min-w-0 flex-col gap-(--space-0_5)">
          <span className="break-words text-body leading-snug font-medium text-fg">
            <SearchMark text={quoted(row.name)} query={q} />
          </span>
          <span className="break-words text-assist leading-list text-fg3">{nameSub(row)}</span>
        </div>
      ),
  },
  {
    head: COLUMN_HEADS.placeNames[1] ?? '',
    width: '6.25rem',
    className: 'align-top',
    skeleton: { width: '70%' },
    // Most mentioned first, or fewest: the server sorts both ways (*click again for fewest*).
    sortable: true,
    cell: ({ row }) => {
      if (row.lane !== 'placeNames') return null;
      const shares = mentionsShares(row.messages, row.skatedMessages);
      return (
        <span
          data-slot="corpus-row-mentions"
          className="flex flex-col gap-(--space-1_5) pt-(--space-1_5)"
        >
          <span className="sr-only">
            {PLACE_NAME_WORDS.mentionsLabel(row.messages, row.skatedMessages)}
          </span>
          <span aria-hidden="true" className="relative block h-[6px] w-full bg-lift-05">
            <span
              className="absolute inset-y-0 left-0 bg-line2"
              style={{ width: `${shares.all * 100}%` }}
            />
            <span
              className="absolute inset-y-0 left-0 bg-fg2 in-data-selected:bg-fg"
              style={{ width: `${shares.skated * 100}%` }}
            />
          </span>
          <span
            aria-hidden="true"
            className="flex items-baseline gap-(--space-1) whitespace-nowrap"
          >
            <span className="font-(family-name:--family-mono) text-mono-sm text-fg">
              {row.messages.toLocaleString('en-US')}
            </span>
            <span className="text-assist text-fg3">
              · {PLACE_NAME_WORDS.skated(row.skatedMessages)}
            </span>
          </span>
        </span>
      );
    },
  },
  {
    head: COLUMN_HEADS.placeNames[2] ?? '',
    width: '8rem',
    className: 'align-top',
    skeleton: { width: '70%' },
    cell: ({ row }) => {
      if (row.lane !== 'placeNames') return null;
      const lake = lakeCell(row);
      return (
        <span data-slot="corpus-row-lake" className="flex min-w-0 flex-col gap-(--space-0_5)">
          <span
            data-tone={lake.tone}
            className={cn(
              'break-words text-row leading-snug font-medium',
              lake.tone === 'warn' ? 'text-warn' : lake.tone === 'quiet' ? 'text-fg2' : 'text-fg1',
            )}
          >
            {lake.label}
          </span>
          {lake.sub !== null && (
            <span className="break-words text-assist leading-list text-fg3">{lake.sub}</span>
          )}
        </span>
      );
    },
  },
];

/** The card's thumbnail, px. */
const PIN_THUMB = 72;

/**
 * **Promotion candidates' one column** (4.9, B01-7d): each pin as the board's card, in the frame's
 * grid (one tab stop, the cursor, the end tab) — its shape's thumbnail (the pin alone, never the
 * lake's shore: GR44), its type, *Also a pattern* (GR37) and what it becomes; its lake and place;
 * its town and shape; last winter's line across the card; who reported it, its confirmations and
 * votes (*No one voted it gone*, GR50); its description. A decided tab's card says who decided.
 */
const PROMOTION_COLUMNS: readonly TaskColumn[] = [
  {
    head: COLUMN_HEADS.promotion[0] ?? '',
    width: null,
    className: 'min-w-0 align-top',
    skeleton: { width: '14rem', className: 'h-[4.5rem]' },
    cell: ({ view, row, q }) => {
      if (row.lane !== 'promotion') return null;
      const c = promotionCardView(row);
      return (
        <div data-slot="corpus-row-candidate" className="flex min-w-0 flex-col gap-(--space-2)">
          <div className="flex min-w-0 gap-(--space-3)">
            <ShapeThumb
              rings={row.thumb}
              size={PIN_THUMB}
              label={PROMOTION_WORDS.thumb(row.lake)}
            />
            <div className="flex min-w-0 flex-1 flex-col gap-(--space-1)">
              <span className="flex min-w-0 flex-wrap items-center gap-x-(--space-2) gap-y-(--space-1)">
                <span className="text-kick leading-none font-semibold tracking-kick whitespace-nowrap text-bad uppercase">
                  {c.kind}
                </span>
                {c.alsoPattern !== null && (
                  <Badge variant="outline" data-slot="corpus-row-also">
                    {c.alsoPattern}
                  </Badge>
                )}
              </span>
              <span className="break-words font-medium leading-snug text-fg in-data-decided:text-fg2">
                <SearchMark text={c.title} query={q} />
              </span>
              <span className="truncate text-assist leading-list text-fg3">{c.sub}</span>
              <span className="flex min-w-0 items-baseline gap-(--space-1_5) text-assist leading-list">
                <span className="text-kick leading-none font-medium tracking-kick text-fg3 uppercase">
                  {PROMOTION_WORDS.becomes}
                </span>
                <span data-slot="corpus-row-becomes" className="truncate text-fg1">
                  {c.becomes}
                </span>
              </span>
            </div>
          </div>
          <FittedSeasonLine line={seasonLineView(row)} />
          <span
            data-slot="corpus-row-facts"
            className="flex flex-wrap gap-x-(--space-2) text-assist leading-list text-fg2"
          >
            {c.facts.map((f, i) => (
              <span key={f.text} className={cn(f.tone === 'warn' && 'text-warn')}>
                {i > 0 && <span className="pe-(--space-2) text-fg3">·</span>}
                {f.text}
              </span>
            ))}
          </span>
          {c.description !== null && c.description !== '' && (
            <span className="line-clamp-2 border-0 border-l border-solid border-fg3 ps-(--space-3) text-assist leading-list text-fg2 italic">
              {c.description}
            </span>
          )}
          {view.decision !== null && (
            <span data-slot="corpus-row-decision" className="truncate text-assist text-fg3">
              {view.decision}
            </span>
          )}
        </div>
      );
    },
  },
];

/**
 * **A lane's wide table** for the rows in hand: its columns, and the least width (rem) the list
 * needs to draw them. Where the list is narrower — or the lane draws none for these rows — the
 * lane's own columns ({@link TASK_COLUMNS}) stand: a table never scrolls sideways.
 */
export type WideTaskColumns = { columns: readonly TaskColumn[]; leastRem: number };

/**
 * **The lanes with a wide table** (B01-7d's Recurrence, in the library's layout: each winter of its
 * window a column, board 4.8's own) — computed from the rows, whose winters are its heads.
 */
export const WIDE_TASK_COLUMNS: Partial<
  Record<CorpusTaskLane, (rows: readonly CorpusRowView[]) => WideTaskColumns | null>
> = {
  recurrence: recurrenceWideColumns,
};

/**
 * The rows' width in rem while `on` (a lane with a wide table), else 0: the list's (`ref`) less the
 * scrollbar's gutter its rows keep (`gutterOf`) — set before paint, and again on every resize (a lane
 * change that moves the list's width, a window). A list hidden (the narrow rule's open task) measures
 * 0 and keeps its last width, so the way back draws the columns it left.
 */
function useWidthRem(
  ref: RefObject<HTMLElement | null>,
  gutterOf: RefObject<HTMLElement | null>,
  on: boolean,
): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    // (The ref is set before layout effects run; the guard is for the type.)
    /* v8 ignore next */
    if (!on || el === null) return;
    const check = () => {
      const px = el.getBoundingClientRect().width;
      if (px === 0) return;
      const gutter = gutterOf.current;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      setWidth((px - (gutter === null ? 0 : gutter.offsetWidth - gutter.clientWidth)) / rem);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, gutterOf, on]);
  return on ? width : 0;
}

/** **Each lane's columns**, in the board's order. */
export const TASK_COLUMNS: Record<CorpusTaskLane, readonly TaskColumn[]> = {
  duplicates: PAIR_COLUMNS,
  nameConflicts: frameColumns('nameConflicts', '5.5rem', '4rem'),
  classConflicts: frameColumns('classConflicts', '8.5rem', '3.5rem'),
  orphanBays: BAY_COLUMNS,
  chordRefits: REFIT_COLUMNS,
  placeNames: PLACE_NAME_COLUMNS,
  // B01-7d's: the pass's two (W5's) and Known features' cards (S9's, `handlers/Features`).
  recurrence: RECURRENCE_COLUMNS,
  promotion: PROMOTION_COLUMNS,
  knownFeatures: KNOWN_FEATURE_COLUMNS,
};

/** A row as the table holds it: the frame's view beside the server's row. */
type HeldRow = TaskRowView & { source: CorpusRowView };

const heldRow = (row: CorpusRowView, now: number): HeldRow => ({
  ...taskRowView(row, now),
  source: row,
});

export function TaskTable({
  lane,
  label,
  list,
  emptyWords,
  tail = null,
  selectedId,
  q,
  now,
  onOpen,
  onLoadMore,
  onRetry,
  paused = false,
  order,
  gridRef,
  className,
}: TaskTableProps) {
  const base = useId();
  const rowId = (id: string) => `${base}-${id}`;
  const scroller = useRef<HTMLDivElement | null>(null);
  const typed = useRef({ text: '', at: 0 });
  const done = list.status === 'done';
  const open = useMemo(() => list.rows.map((r) => heldRow(r, now)), [list.rows, now]);
  // The decided tail is drawn (and in the cursor's reach) only under a list whose every row is in.
  const decided = useMemo(
    () => (done && tail !== null ? tail.rows.map((r) => heldRow(r, now)) : []),
    [done, tail, now],
  );
  const rows: readonly HeldRow[] = useMemo(() => [...open, ...decided], [open, decided]);
  const loading = list.status === 'loading' || list.status === 'unread';

  const [cursorId, setCursorId] = useState<string | null>(null);
  // A task opened from elsewhere (a link, the back button) takes the cursor.
  useEffect(() => {
    if (selectedId !== null) setCursorId(selectedId);
  }, [selectedId]);
  const cursor = rows.findIndex((r) => r.id === cursorId);
  const scrollToCursor = useRef(false);
  useLayoutEffect(() => {
    if (!scrollToCursor.current || cursor < 0) return;
    scrollToCursor.current = false;
    document.getElementById(rowId(rows[cursor]?.id ?? ''))?.scrollIntoView?.({ block: 'nearest' });
  });

  const maybeLoadMore = useLoadAhead(
    scroller,
    !paused && list.status === 'more',
    onLoadMore,
    rows.length,
  );

  const moveTo = (index: number) => {
    const row = rows[index];
    if (row === undefined) return;
    scrollToCursor.current = true;
    setCursorId(row.id);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (rows.length === 0) return;
    const at = cursor;
    const step = (to: number) => {
      event.preventDefault();
      moveTo(Math.max(0, Math.min(rows.length - 1, to)));
    };
    if (event.key === 'ArrowDown') return step(at < 0 ? 0 : at + 1);
    if (event.key === 'ArrowUp') return step(at < 0 ? 0 : at - 1);
    if (event.key === 'Home') return step(0);
    if (event.key === 'End') return step(rows.length - 1);
    const stamp = event.timeStamp;
    const running = typed.current.text !== '' && stamp - typed.current.at <= TYPE_AHEAD_MS;
    if (event.key === 'Enter' || (event.key === ' ' && !running)) {
      // ⇧⏎ is the page's (back to the list), never an open.
      if (at < 0 || event.shiftKey) return;
      event.preventDefault();
      // A held key opens once.
      if (event.repeat) return;
      onOpen((rows[at] as TaskRowView).id);
      return;
    }
    if (event.key.length !== 1) return;
    // / is the page's (to the search), never a type-ahead letter.
    if (event.key === '/') return;
    // G and ? belong to the keyboard layer unless a type-ahead run is under way.
    if (!running && /^[g?]$/i.test(event.key)) return;
    event.preventDefault();
    const text = running ? typed.current.text + event.key : event.key;
    typed.current = { text, at: stamp };
    const lower = text.toLocaleLowerCase();
    const repeat = lower.length > 1 && [...lower].every((c) => c === lower[0]);
    const query = repeat ? lower.charAt(0) : lower;
    const from = query.length === 1 ? at + 1 : Math.max(0, at);
    for (let i = 0; i < rows.length; i++) {
      const index = (from + i) % rows.length;
      if ((rows[index] as TaskRowView).title.toLocaleLowerCase().startsWith(query)) {
        moveTo(index);
        return;
      }
    }
  };

  // Focus from a press leaves the cursor to the row pressed; from the keyboard it lands on the open
  // task's row (back from the inspector), else where it was, else the first row.
  const pressing = useRef(false);
  const onFocus = (event: FocusEvent<HTMLTableElement>) => {
    const pressed = pressing.current;
    pressing.current = false;
    if (pressed || rows.length === 0 || event.target !== event.currentTarget) return;
    const opened = rows.findIndex((r) => r.id === selectedId);
    if (opened >= 0) return moveTo(opened);
    if (cursor >= 0) return;
    moveTo(0);
  };

  // A lane with a wide table draws it where the list holds it (and its rows share one), else its own.
  const root = useRef<HTMLDivElement | null>(null);
  const wideOf = WIDE_TASK_COLUMNS[lane];
  const widthRem = useWidthRem(root, scroller, wideOf !== undefined);
  const wide = useMemo(
    () => (wideOf === undefined || loading ? null : wideOf(rows.map((r) => r.source))),
    [wideOf, loading, rows],
  );
  // Half a pixel's slack: a list exactly the least may measure a fraction under it.
  const drawWide = wide !== null && widthRem >= wide.leastRem - 1 / 32;
  const columns = drawWide ? wide.columns : TASK_COLUMNS[lane];
  const colgroup = (
    <colgroup>
      {columns.map((col, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a lane's columns are fixed, by position
        <col key={i} {...(col.width !== null && { style: { width: col.width } })} />
      ))}
    </colgroup>
  );
  // A head that sorts is a button, so the heads are read (and reached) only when one does.
  const sorts = order !== undefined && columns.some((col) => col.sortable === true);

  const renderRow = (row: HeldRow, index: number) => {
    const selected = row.id === selectedId;
    return (
      <TableRow
        key={row.id}
        id={rowId(row.id)}
        role="row"
        aria-selected={selected}
        aria-rowindex={index + 1}
        data-cursor={index === cursor ? '' : undefined}
        data-decided={row.decision !== null ? '' : undefined}
        clickable
        selected={selected}
        dim={row.decision !== null && !selected}
        tabIndex={-1}
        onMouseDown={() => {
          pressing.current = true;
        }}
        onClick={() => {
          setCursorId(row.id);
          onOpen(row.id);
        }}
        className="data-cursor:in-focus-visible:bg-lift-05"
      >
        {columns.map((col, i) => (
          <TableCell
            // biome-ignore lint/suspicious/noArrayIndexKey: a lane's columns are fixed, by position
            key={i}
            role="gridcell"
            {...(col.align !== undefined && { align: col.align })}
            {...(col.mono === true && { mono: true })}
            className={col.className}
          >
            {col.cell({ view: row, row: row.source, q })}
          </TableCell>
        ))}
      </TableRow>
    );
  };

  const stoppedEarly = list.status === 'budget';
  const endWords =
    list.status === 'done'
      ? open.length === 0
        ? emptyWords
        : allOf(open.length)
      : list.status === 'more' || list.status === 'fetching'
        ? LOADING_MORE
        : stoppedEarly
          ? MORE_TO_READ
          : list.status === 'capped'
            ? SEARCH_CAPPED
            : null;

  return (
    <div
      ref={root}
      data-slot="corpus-task-table"
      data-columns={wideOf === undefined ? undefined : drawWide ? 'wide' : 'narrow'}
      className={cn('flex min-h-0 flex-1 flex-col', className)}
    >
      {/* The heads keep the gutter the rows' scrollbar takes (none where the system overlays it), so
          they sit over their columns either way — a wide table's months over the ticks they name. */}
      <div data-slot="corpus-task-heads-box" className="overflow-hidden [scrollbar-gutter:stable]">
        <Table
          data-slot="corpus-task-heads"
          className="table-fixed"
          {...(sorts ? { 'aria-label': SORT_HEADS(label) } : { 'aria-hidden': true })}
        >
          {colgroup}
          <thead>
            <tr>
              {columns.map((col, i) => (
                <TableHead
                  // biome-ignore lint/suspicious/noArrayIndexKey: a lane's columns are fixed, by position
                  key={i}
                  sticky={false}
                  {...(col.align !== undefined && { align: col.align })}
                  {...(sorts &&
                    col.sortable === true && {
                      sort: order.value,
                      onSort: () => order.onChange(order.value === 'desc' ? 'asc' : 'desc'),
                    })}
                  className={cn('pt-(--space-3)', col.headClassName)}
                >
                  {col.head}
                </TableHead>
              ))}
            </tr>
          </thead>
        </Table>
      </div>
      <div
        ref={scroller}
        data-slot="corpus-task-scroll"
        className="min-h-0 flex-1 overflow-y-auto pb-(--space-14) [scrollbar-gutter:stable]"
        onScroll={maybeLoadMore}
      >
        <Table
          ref={gridRef}
          role="grid"
          aria-label={label}
          aria-busy={loading || undefined}
          aria-rowcount={done ? rows.length : -1}
          aria-activedescendant={cursor >= 0 ? rowId(rows[cursor]?.id ?? '') : undefined}
          tabIndex={0}
          data-slot="corpus-task-grid"
          {...{ [KEYS_PASS_THROUGH]: '' }}
          onKeyDown={onKeyDown}
          onFocus={onFocus}
          className="table-fixed outline-none focus-visible:shadow-[inset_0_0_0_var(--stroke-hair)_var(--fg)]"
        >
          {colgroup}
          <tbody>
            {loading
              ? Array.from({ length: 6 }, (_, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a placeholder is its index
                  <TableRow key={i} aria-hidden="true" data-skeleton="">
                    {columns.map((col, c) => (
                      <TableCell
                        // biome-ignore lint/suspicious/noArrayIndexKey: a lane's columns are fixed, by position
                        key={c}
                        {...(col.align !== undefined && { align: col.align })}
                      >
                        <SkeletonText
                          width={col.skeleton.width}
                          {...(col.skeleton.className !== undefined && {
                            className: col.skeleton.className,
                          })}
                        />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              : open.map((row, i) => renderRow(row, i))}
            {!loading && endWords !== null && (
              // The end tab, between the open rows and the decided ones: room, not a row of the grid.
              // biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: the list's end tab, never a row the cursor reaches
              <tr role="presentation" data-slot="corpus-end-row">
                <td colSpan={columns.length} className="p-0">
                  <ListEnd data-slot="corpus-end" data-status={list.status}>
                    {endWords}
                  </ListEnd>
                </td>
              </tr>
            )}
          </tbody>
          {decided.length > 0 && (
            <tbody data-slot="corpus-tail">
              <TableGroupRow
                colSpan={columns.length}
                label={tail?.title ?? ''}
                count={decided.length}
              />
              {decided.map((row, i) => renderRow(row, open.length + i))}
            </tbody>
          )}
        </Table>
        {/* Mounted in every state, so a failure's words are announced as they come. */}
        <RetryNote
          data-slot="corpus-list-error"
          className="px-gutter pt-(--space-3) empty:p-0"
          onRetry={onRetry}
          pending={list.retryPending === true}
        >
          {list.status === 'error' ? LIST_FAILED : null}
        </RetryNote>
        {stoppedEarly && onLoadMore !== undefined && (
          <div className="flex justify-center px-gutter py-(--space-3)">
            <Button size="xs" data-slot="corpus-read-more" onClick={onLoadMore}>
              {READ_MORE}
            </Button>
          </div>
        )}
        <RetryNote
          data-slot="corpus-tail-error"
          className="px-gutter pt-(--space-3) empty:p-0"
          {...(tail?.failure != null && { onRetry: tail.failure.retry })}
          pending={tail?.failure?.pending === true}
        >
          {tail?.failure != null && done ? TAIL_FAILED : null}
        </RetryNote>
      </div>
    </div>
  );
}

/** A name with the search marked, and — on a one-letter conflict — the letter where it parts. */
function Name({ name, q }: { name: MarkedName; q: string }) {
  if (name.mark === null) return <SearchMark text={name.text} query={q} />;
  const chars = [...name.text];
  return (
    <>
      {chars.slice(0, name.mark).join('')}
      <span
        data-slot="corpus-parting-letter"
        className="bg-fg2 px-px text-bg in-data-selected:bg-fg"
      >
        {chars[name.mark]}
      </span>
      {chars.slice(name.mark + 1).join('')}
    </>
  );
}
