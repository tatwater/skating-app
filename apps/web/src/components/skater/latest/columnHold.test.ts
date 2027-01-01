import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { endOffset, type Hold, holdAt, movedOffset } from './columnHold';

/** Where the browser puts a column laid out as `hold`, with the page at `scrolled`: `position: sticky`. */
function stuck(hold: Hold, scrolled: number, view: number, column: number, track: number): number {
  const laid = hold.lead - scrolled;
  const last = track - column - scrolled;
  if (hold.edge === 'top') return Math.max(laid, Math.min(last, hold.inset));
  // By its foot: no lower than `inset` past the view's own, and never over the track's head.
  return Math.min(laid, Math.max(-scrolled, view - hold.inset - column));
}

describe('a side column beside the page', () => {
  it('stays at the top when all of it fits', () => {
    const heights = { view: 800, column: 500 };
    expect(endOffset(heights)).toBe(0);
    expect(movedOffset(0, 300, heights)).toBe(0);
    expect(holdAt(0, 900, 'down', heights, 4000)).toEqual({ lead: 0, edge: 'top', inset: 0 });
  });

  it('goes with the page until its end shows, and holds', () => {
    const heights = { view: 500, column: 800 };
    expect(movedOffset(0, 100, heights)).toBe(-100);
    expect(movedOffset(-100, 900, heights)).toBe(-300);
  });

  it('comes back from there as soon as the reader turns round', () => {
    const heights = { view: 500, column: 800 };
    expect(movedOffset(-300, -40, heights)).toBe(-260);
    expect(movedOffset(-260, -900, heights)).toBe(0);
  });

  it('stands where it is said to, wherever the reader turns, and never past the page’s end', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 200, max: 1200 }),
        fc.integer({ min: 1, max: 3000 }),
        fc.integer({ min: 0, max: 6000 }),
        fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 1, maxLength: 20 }),
        (view, column, more, stops) => {
          const heights = { view, column };
          const track = Math.max(column, view) + more;
          const end = track - view;
          let [scrolled, offset] = [0, 0];
          let going: 'down' | 'up' = 'down';
          let hold = holdAt(offset, scrolled, going, heights, track);
          for (const stop of stops) {
            const next = Math.round(stop * end);
            const by = next - scrolled;
            if (by === 0) continue;
            scrolled = next;
            offset = movedOffset(offset, by, heights);
            // Laid out again only on a turn, as the component does.
            const way = by > 0 ? 'down' : 'up';
            if (way !== going) {
              going = way;
              hold = holdAt(offset, scrolled, going, heights, track);
            }
            expect(offset).toBeLessThanOrEqual(0);
            expect(offset).toBeGreaterThanOrEqual(endOffset(heights));
            expect(hold.lead).toBeGreaterThanOrEqual(0);
            expect(hold.lead + column).toBeLessThanOrEqual(track);
            expect(stuck(hold, scrolled, view, column, track)).toBeCloseTo(offset, 6);
          }
        },
      ),
    );
  });
});
