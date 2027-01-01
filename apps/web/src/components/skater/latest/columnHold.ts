/**
 * Where a side column stands as the page beside it scrolls (`HeldColumn`). One that fits stays at the
 * top of the view. A taller one moves with the page until its end shows, holds there, and moves again
 * as soon as the reader turns round, until its head shows.
 *
 * `offset` is how far the column's head is above the view's top: 0 with the head showing, down to
 * `view - column` with the end showing.
 */
export interface Heights {
  /** The view's: what the page scrolls in. */
  view: number;
  /** The column's own. */
  column: number;
}

/** The offset with the column's end showing: 0 when all of it fits. */
export const endOffset = ({ view, column }: Heights): number => Math.min(0, view - column);

/** The offset once the page has moved `by` (down is more). */
export const movedOffset = (offset: number, by: number, heights: Heights): number =>
  Math.min(0, Math.max(endOffset(heights), offset - by));

export interface Hold {
  /**
   * Where the column lies in the page while it moves with it: the room over it, or, below 0, how much
   * of its head is over the page's own top.
   */
  lead: number;
  /** The edge it sticks by, and how far past the view's own edge: never more than the other way. */
  edge: 'top' | 'bottom';
  inset: number;
  /** Where that puts its head: as asked, unless the page ends first. */
  offset: number;
}

/**
 * The layout that puts the column at `offset` with the page at `scrolled`, and does the rest without a
 * script until the reader turns round: lying where it is now, and sticky on the edge that stops it the
 * way it's going. `track` is how tall the page is beside it.
 *
 * It stays where the reader left it when the page moves without them: a list that starts over puts the
 * page at its top with the column's head still out of view (a `lead` below 0), and a filter pressed there
 * is still under the pointer. Only the page's end moves it, since it never makes the page longer.
 */
export function holdAt(
  offset: number,
  scrolled: number,
  going: 'down' | 'up',
  heights: Heights,
  track: number,
): Hold {
  const inset = endOffset(heights);
  if (inset === 0) return { lead: 0, edge: 'top', inset: 0, offset: 0 };
  const lead = Math.min(Math.max(0, track - heights.column), scrolled + offset);
  return { lead, edge: going === 'down' ? 'top' : 'bottom', inset, offset: lead - scrolled };
}
