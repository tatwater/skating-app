import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { seasonOf } from './season';
import { supportClearCutoff, supportClearCutoffOf, supportClearsFrom } from './supportClear';

const DAY = 86_400_000;
/** 1900 to 2200, in milliseconds: every instant the property reaches. */
const instant = fc.integer({ min: Date.UTC(1900, 0, 1), max: Date.UTC(2200, 0, 1) });

describe('when a resolved support conversation is cleared (D434)', () => {
  it('the cutoff is 1 June of the season’s start year, and it moves at 1 July 00:00 UTC', () => {
    expect(supportClearCutoffOf(2026)).toBe(Date.UTC(2026, 5, 1));
    // The last instant of June still reads last season's cutoff; the first of July reads this one's.
    expect(supportClearCutoff(Date.UTC(2027, 5, 30, 23, 59, 59, 999))).toBe(Date.UTC(2026, 5, 1));
    expect(supportClearCutoff(Date.UTC(2027, 6, 1))).toBe(Date.UTC(2027, 5, 1));
    expect(supportClearCutoff(Date.UTC(2026, 11, 31, 23, 59, 59, 999))).toBe(Date.UTC(2026, 5, 1));
    expect(supportClearCutoff(Date.UTC(2027, 0, 1))).toBe(Date.UTC(2026, 5, 1));
  });

  it('a ticket resolved before 1 June goes that July; on or after 1 June, the July after', () => {
    expect(supportClearsFrom(Date.UTC(2026, 4, 31, 23, 59, 59, 999))).toBe(Date.UTC(2026, 6, 1));
    expect(supportClearsFrom(Date.UTC(2026, 5, 1))).toBe(Date.UTC(2027, 6, 1));
    expect(supportClearsFrom(Date.UTC(2026, 11, 31))).toBe(Date.UTC(2027, 6, 1));
    expect(supportClearsFrom(Date.UTC(2027, 0, 1))).toBe(Date.UTC(2027, 6, 1));
  });

  it('the cutoff and the promise agree: a ticket is past the cutoff exactly from the July it is due', () => {
    fc.assert(
      fc.property(instant, instant, (resolvedAt, now) => {
        expect(resolvedAt < supportClearCutoff(now)).toBe(now >= supportClearsFrom(resolvedAt));
      }),
      { numRuns: 2_000 },
    );
  });

  it('around every July switchover, to the millisecond', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1901, max: 2199 }),
        fc.integer({ min: 0, max: DAY }),
        (year, d) => {
          const july = Date.UTC(year, 6, 1);
          // One millisecond before: last season's cutoff; at it and after: this season's.
          expect(supportClearCutoff(july - 1)).toBe(Date.UTC(year - 1, 5, 1));
          expect(supportClearCutoff(july)).toBe(Date.UTC(year, 5, 1));
          expect(supportClearCutoff(july + d)).toBe(Date.UTC(year, 5, 1));
          // A ticket resolved at 31 May 23:59:59.999 goes at this switchover; one at 1 June 00:00, not.
          const june = Date.UTC(year, 5, 1);
          expect(june - 1 < supportClearCutoff(july)).toBe(true);
          expect(june < supportClearCutoff(july)).toBe(false);
          expect(june < supportClearCutoff(Date.UTC(year + 1, 6, 1))).toBe(true);
        },
      ),
    );
  });

  it('a conversation lives at least a month after it goes quiet, and never past thirteen', () => {
    fc.assert(
      fc.property(instant, (resolvedAt) => {
        const from = supportClearsFrom(resolvedAt);
        expect(from - resolvedAt).toBeGreaterThanOrEqual(30 * DAY);
        expect(from - resolvedAt).toBeLessThanOrEqual(396 * DAY);
      }),
    );
  });

  it('the cutoff never moves back, and is always at least 30 days behind the clock', () => {
    fc.assert(
      fc.property(instant, instant, (a, b) => {
        const [early, late] = a <= b ? [a, b] : [b, a];
        expect(supportClearCutoff(early)).toBeLessThanOrEqual(supportClearCutoff(late));
        expect(late - supportClearCutoff(late)).toBeGreaterThanOrEqual(30 * DAY);
        expect(supportClearCutoff(late)).toBe(supportClearCutoffOf(seasonOf(late)));
      }),
    );
  });
});
