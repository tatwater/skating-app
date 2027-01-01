import type { ComponentProps, CSSProperties } from 'react';

import { cn } from '@/lib/utils';

/**
 * **A thickness reading on a map**: a dot on the spot and a small plate over it with the figure, as a gauge
 * is read. It has its own shape on purpose: a hazard's mark is a square with a sign in it and a photo's pin a
 * round number, and this must be taken for neither. Plain ink on the plate, and the warning's color for a
 * reading the thin-ice warning is for.
 *
 * It takes no pointer: whatever is under it, a hazard above all, gets the press.
 */

/** From the spot up to the plate, px: clear of a mark on the same spot. */
const READING_STEM = 13;
/** One reading's line on the plate, px. */
const READING_ROW = 15;
/** The dot, with its halo, px across. */
const DOT = 9;

interface ReadingRow {
  /** The letter the report's own line for it has: "A". */
  letter: string;
  text: string;
  thin: boolean;
}

/** Which side of its spot a plate hangs on. */
type ReadingSide = 'above' | 'below' | 'left' | 'right';

const STEM_ON: Record<ReadingSide, string> = {
  above: 'bottom-0 -left-px h-(--stem) w-0.5',
  below: 'top-0 -left-px h-(--stem) w-0.5',
  right: 'left-0 -top-px h-0.5 w-(--stem)',
  left: 'right-0 -top-px h-0.5 w-(--stem)',
};
const PLATE_ON: Record<ReadingSide, string> = {
  above: 'bottom-(--stem) left-0 -translate-x-1/2',
  below: 'top-(--stem) left-0 -translate-x-1/2',
  right: 'left-(--stem) top-0 -translate-y-1/2',
  left: 'right-(--stem) top-0 -translate-y-1/2',
};

/**
 * The plate and its stem, its point at the element's own top left. Several readings too near one another to
 * tell apart share one, a row each; `more` counts those it has no row for.
 */
function ReadingTag({
  rows,
  more = 0,
  side = 'above',
  className,
  style,
  ...props
}: Omit<ComponentProps<'span'>, 'children'> & {
  rows: readonly ReadingRow[];
  more?: number;
  side?: ReadingSide;
}) {
  return (
    <span
      data-slot="reading-tag"
      data-side={side}
      className={cn('block size-0', className)}
      style={{ '--stem': `${READING_STEM}px`, ...style } as CSSProperties}
      {...props}
    >
      <i aria-hidden="true" className={cn('absolute block bg-fg', STEM_ON[side])} />
      <span
        aria-hidden="true"
        className={cn(
          'absolute flex w-max flex-col overflow-hidden rounded-[3px] border border-solid border-fg bg-bg text-[0.6875rem] font-semibold tabular-nums ring-1 ring-(--map-ground)',
          PLATE_ON[side],
        )}
      >
        {rows.map(({ letter, text, thin }) => (
          <span
            key={letter}
            data-slot="reading-row"
            data-thin={thin ? '' : undefined}
            className={cn('flex items-center gap-1 px-1', thin ? 'bg-warn text-bg' : 'text-fg')}
            style={{ height: READING_ROW }}
          >
            <b className="text-[0.5625rem] font-medium">{letter}</b>
            {text}
          </span>
        ))}
        {more > 0 && (
          <span className="flex items-center px-1 text-fg1" style={{ height: READING_ROW }}>
            +{more} more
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
  READING_ROW,
  READING_STEM,
  ReadingDot,
  ReadingLetter,
  type ReadingRow,
  type ReadingSide,
  ReadingTag,
};
