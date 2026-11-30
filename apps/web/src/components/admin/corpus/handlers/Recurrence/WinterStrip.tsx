import { cn } from '@/lib/utils';

import { STRIP_FIRST_DAY, STRIP_MONTHS, stripPlace, type WinterCell } from './recurrenceModel';
import { RECURRENCE_WORDS as W } from './recurrenceWords';

/**
 * **A pattern's winters, side by side** (board 4.8's strip; a kit candidate, `WinterStrip`): one cell
 * per winter of the window, November to March across it — a tick for each pin where it was first
 * reported, the run between the first and last a brighter rule; a winter with no pin of the pattern
 * says *No pins* (never *none* of anything else, D3); a winter seen but computed before its pins'
 * dates were kept is a lit cell with no ticks. Where the list is narrow (its rows' own strip, the
 * list at 420), each cell's winter is written under it; where it is wide, each winter is a column of
 * the table and its head ({@link WinterHead}) names it once, over the months' letters, and the row
 * draws each cell alone ({@link WinterCellMark}). The cell's own words are a reader's; the drawing
 * is hidden from them.
 */

/** A cell's drawing box, px (the board's 64 × 22). */
const CELL = { width: 64, height: 22 } as const;
const BASE_Y = 15;
const TICK_TOP = 7;
/** The line's ends inside the cell. */
const LEFT = 2;
const RIGHT = 62;

const x = (place: number) => LEFT + place * (RIGHT - LEFT);

/** One winter's cell: the drawing, and — in a row's own strip — its winter written under it. */
export function WinterCellMark({ cell, labels = false }: { cell: WinterCell; labels?: boolean }) {
  const ticks = cell.ticks;
  return (
    <span
      data-slot="winter-cell"
      data-seen={cell.seen ? '' : undefined}
      className="flex flex-col gap-(--space-0_5)"
    >
      <span role="img" aria-label={cell.aria} className="block">
        <svg
          aria-hidden="true"
          width={CELL.width}
          height={CELL.height}
          viewBox={`0 0 ${CELL.width} ${CELL.height}`}
          className="block"
        >
          <rect x={0} y={3} width={CELL.width} height={CELL.height - 3} className="fill-lift-05" />
          {!cell.seen ? (
            <text
              x={CELL.width / 2}
              y={15.5}
              textAnchor="middle"
              // *No pins yet* runs 69 px at the cell's tracking, past its 64: untracked and held to
              // the line's width (whatever a renderer's glyphs), it stays inside the cell.
              {...(cell.underway && { textLength: RIGHT - LEFT, lengthAdjust: 'spacingAndGlyphs' })}
              className={cn(
                'fill-fg3 font-(family-name:--family-mono) text-[8px] uppercase',
                cell.underway ? 'tracking-normal' : 'tracking-[0.08em]',
              )}
            >
              {cell.underway ? W.noPinsYet : W.noPins}
            </text>
          ) : ticks === null ? (
            <text
              x={CELL.width / 2}
              y={15.5}
              textAnchor="middle"
              className="fill-fg2 font-(family-name:--family-mono) text-[8px] tracking-[0.08em] uppercase"
            >
              {W.seenUndated}
            </text>
          ) : (
            <>
              <line x1={LEFT} y1={BASE_Y} x2={RIGHT} y2={BASE_Y} className="stroke-fg3" />
              {ticks.length > 1 && (
                <line
                  x1={x(ticks[0] as number)}
                  y1={BASE_Y}
                  x2={x(ticks.at(-1) as number)}
                  y2={BASE_Y}
                  strokeWidth={2}
                  className="stroke-fg1"
                />
              )}
              {ticks.map((t, i) => (
                <line
                  // biome-ignore lint/suspicious/noArrayIndexKey: a pin's tick is its place in order
                  key={i}
                  x1={x(t)}
                  y1={TICK_TOP}
                  x2={x(t)}
                  y2={BASE_Y}
                  strokeWidth={1.5}
                  className="stroke-fg"
                />
              ))}
            </>
          )}
        </svg>
      </span>
      {labels && (
        <span
          aria-hidden="true"
          className="font-(family-name:--family-mono) text-[0.5625rem] leading-none tracking-normal text-fg3"
        >
          {cell.label}
        </span>
      )}
    </span>
  );
}

export function WinterStrip({
  cells,
  labels = true,
  className,
}: {
  cells: readonly WinterCell[];
  /** Write each cell's winter under it (the list's rows); off where a head names them. */
  labels?: boolean;
  className?: string;
}) {
  return (
    <span data-slot="winter-strip" className={cn('flex items-start gap-(--space-1_5)', className)}>
      {cells.map((c) => (
        <WinterCellMark key={c.season} cell={c} labels={labels} />
      ))}
    </span>
  );
}

/** Each month's letter's place across the cell, N D J F M, as the ticks are placed. */
const MONTH_X = STRIP_MONTHS.map((d) => x(stripPlace(STRIP_FIRST_DAY + d)) + 1);

/**
 * **A winter's column head** (board 4.8's `th.wh`): the winter, then November to March's letters
 * across a cell's width, placed as its ticks are — the months' key, drawn once per column over the
 * rows, never in a row. The winter the run computed in, not over then, is marked as under way over
 * its name, so every head's winter and letters keep one line across the row.
 */
export function WinterHead({ label, underway }: { label: string; underway: boolean }) {
  return (
    <span data-slot="winter-head" className="flex flex-col gap-(--space-1)">
      {underway && (
        <span
          data-slot="winter-head-underway"
          className="font-(family-name:--family-mono) text-[0.5625rem] leading-none tracking-normal text-fg3"
        >
          {W.underway}
        </span>
      )}
      <span className="tracking-[0.08em]">{label}</span>
      <svg
        aria-hidden="true"
        width={CELL.width}
        height={10}
        viewBox={`0 0 ${CELL.width} 10`}
        className="block"
      >
        {W.months.map((m, i) => (
          <text
            key={m}
            x={MONTH_X[i]}
            y={8}
            className="fill-fg3 font-(family-name:--family-sans) text-[8px] font-medium tracking-normal"
          >
            {m}
          </text>
        ))}
      </svg>
    </span>
  );
}
