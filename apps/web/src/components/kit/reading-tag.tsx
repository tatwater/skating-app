import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

/**
 * **A thickness reading on a map**: a dot on the spot and a small plate beside it with the figure, as a gauge
 * is read. It has its own shape on purpose: a hazard's mark is a square with a sign in it and a photo's pin a
 * round number, and this must be taken for neither. Plain ink on the plate, and the warning's color for a
 * reading the thin-ice warning is for.
 *
 * It takes no pointer: whatever is under it, a hazard above all, gets the press.
 */

/** From the spot to the nearest a plate goes, px: clear of a mark on the same spot. */
const READING_STEM = 13;
/** One reading's line on the plate, px. */
const READING_ROW = 15;
/** The dot, with its halo, px across. */
const DOT = 9;
/** A letter with no figure, px: as small as that can be read. */
const READING_LETTER = 14;
/** How much wider each more letter makes it, px. */
const READING_LETTER_MORE = 10;

interface ReadingRow {
  /** The letter the report's own line for it has: "A". */
  letter: string;
  text: string;
  thin: boolean;
}

/** Where a plate's middle is from its spot, px. */
interface ReadingAt {
  x: number;
  y: number;
}

const ON_SPOT: ReadingAt = { x: 0, y: 0 };

/**
 * The last line of a plate with no room for them all: the letters of the rest, by which the report's list has their
 * figures. Any the warning is for is told of.
 */
const moreText = (more: readonly string[], thin: number) =>
  `+ ${more.join(' ')}${thin > 0 ? `, ${thin} thin` : ''}`;

/** Straight over the spot, for a plate with `rows` lines. */
const overSpot = (rows: number): ReadingAt => ({
  x: 0,
  y: -(READING_STEM + (rows * READING_ROW + 2) / 2),
});

/** From the spot to its plate, whose middle it runs to: drawn under every plate, so it's never through a figure. */
function ReadingStem({
  at = overSpot(1),
  thin = false,
  className,
  ...props
}: Omit<ComponentProps<'span'>, 'children'> & { at?: ReadingAt; thin?: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-slot="reading-stem"
      className={cn('block size-0', className)}
      {...props}
    >
      <i
        className={cn(
          'absolute -top-px left-0 block h-0.5 origin-left ring-1 ring-(--map-ground)',
          thin ? 'bg-warn' : 'bg-fg',
        )}
        style={{
          width: Math.hypot(at.x, at.y),
          transform: `rotate(${Math.atan2(at.y, at.x)}rad)`,
        }}
      />
    </span>
  );
}

/**
 * The plate, its spot at the element's own top left. Several readings too near one another to
 * tell apart share one, a row each; `more` has the letters of those it has no row for, and `moreThin` counts the thin ones of them.
 */
function ReadingTag({
  rows,
  more = [],
  moreThin = 0,
  at,
  className,
  ...props
}: Omit<ComponentProps<'span'>, 'children'> & {
  rows: readonly ReadingRow[];
  more?: readonly string[];
  moreThin?: number;
  /** Straight over its spot unless it's told. */
  at?: ReadingAt;
}) {
  const { x, y } = at ?? overSpot(rows.length + (more.length > 0 ? 1 : 0));
  return (
    <span data-slot="reading-tag" className={cn('block size-0', className)} {...props}>
      <span
        aria-hidden="true"
        className="absolute flex w-max -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[3px] border border-solid border-fg bg-bg text-[11px] font-semibold tabular-nums ring-1 ring-(--map-ground)"
        style={{ left: x, top: y }}
      >
        {rows.map(({ letter, text, thin }) => (
          <span
            key={letter}
            data-slot="reading-row"
            data-thin={thin ? '' : undefined}
            className={cn('flex items-center gap-1 px-1', thin ? 'bg-warn text-bg' : 'text-fg')}
            style={{ height: READING_ROW }}
          >
            <b className="text-[9px] font-medium">{letter}</b>
            {text}
          </span>
        ))}
        {more.length > 0 && (
          <span
            data-slot="reading-more"
            data-thin={moreThin > 0 ? '' : undefined}
            className={cn('flex items-center px-1', moreThin > 0 ? 'bg-warn text-bg' : 'text-fg1')}
            style={{ height: READING_ROW }}
          >
            {moreText(more, moreThin)}
          </span>
        )}
      </span>
    </span>
  );
}

/** The very spot, its middle at the element's own top left. Every reading has one, whichever plate it's on. */
function ReadingDot({ thin, className, ...props }: ComponentProps<'span'> & { thin: boolean }) {
  return (
    <span
      aria-hidden="true"
      data-slot="reading-dot"
      className={cn(
        'absolute block rounded-full border-2 border-solid border-(--map-ground)',
        thin ? 'bg-warn' : 'bg-fg',
        className,
      )}
      style={{ width: DOT, height: DOT, left: -DOT / 2, top: -DOT / 2 }}
      {...props}
    />
  );
}

/**
 * A reading with no room near it for a plate: its letter, which the report's own line for it has too. It's on the
 * spot, or `at` a little way off on a stem where the spot is under something. Several too near one another to have
 * one each share it, each in its own color.
 */
function ReadingLetterDot({
  rows,
  at = ON_SPOT,
  className,
  ...props
}: Omit<ComponentProps<'span'>, 'children'> & {
  rows: readonly Pick<ReadingRow, 'letter' | 'thin'>[];
  at?: ReadingAt;
}) {
  return (
    <span data-slot="reading-letter-dot" className={cn('block size-0', className)} {...props}>
      <b
        aria-hidden="true"
        className="absolute flex -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full text-[9px] leading-none font-semibold text-bg ring-1 ring-(--map-ground)"
        style={{
          left: at.x,
          top: at.y,
          height: READING_LETTER,
          width: READING_LETTER + (rows.length - 1) * READING_LETTER_MORE,
        }}
      >
        {rows.map(({ letter, thin }) => (
          <span
            key={letter}
            className={cn('grid flex-1 place-items-center', thin ? 'bg-warn' : 'bg-fg')}
          >
            {letter}
          </span>
        ))}
      </b>
    </span>
  );
}

/** The same letter beside the reading's line in the report. */
function ReadingLetter({ letter, thin }: Pick<ReadingRow, 'letter' | 'thin'>) {
  return (
    <span
      data-slot="reading-letter"
      role="img"
      aria-label={`${letter} on the map`}
      className={cn(
        'me-(--space-1_5) inline-grid h-4 min-w-4 place-items-center rounded-[3px] border border-solid px-0.5 align-[0.1em] text-[0.625rem] leading-none font-semibold',
        thin ? 'border-warn bg-warn text-bg' : 'border-fg text-fg',
      )}
    >
      {letter}
    </span>
  );
}

export {
  moreText,
  READING_LETTER,
  READING_LETTER_MORE,
  READING_ROW,
  READING_STEM,
  type ReadingAt,
  ReadingDot,
  ReadingLetter,
  ReadingLetterDot,
  type ReadingRow,
  ReadingStem,
  ReadingTag,
};
