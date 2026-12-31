import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { dayAndPart, PARTS_OF_DAY, partOfDay } from './partOfDay';

const TZ = 'America/New_York';
/** Saturday, January 16, 2027, at this hour in New York. */
const at = (hour: number, day = 16) => Date.UTC(2027, 0, day, hour + 5);
const HOUR = 3_600_000;

describe('partOfDay', () => {
  it('goes by the clock of the place, and calls the small hours that day’s morning', () => {
    const said = [0, 3, 11, 12, 16, 17, 20, 21, 23].map((hour) => partOfDay(at(hour), TZ));
    expect(said).toEqual([
      ...['morning', 'morning', 'morning', 'afternoon', 'afternoon'],
      ...['evening', 'evening', 'night', 'night'],
    ]);
    expect(partOfDay(at(13), 'America/Denver')).toBe('morning');
  });
});

describe('dayAndPart', () => {
  it('says the day as a person would, with the part of it', () => {
    const now = at(22);
    expect(dayAndPart(at(12), 'morning', TZ, now)).toBe('this morning');
    expect(dayAndPart(at(12), 'night', TZ, now)).toBe('tonight');
    expect(dayAndPart(at(12, 12), 'morning', TZ, now)).toBe('Tue morning');
    expect(dayAndPart(at(12, 6), 'morning', TZ, now)).toBe('Jan 6 in the morning');
    expect(dayAndPart(at(12, 6), 'night', TZ, now)).toBe('Jan 6 at night');
    expect(dayAndPart(at(12) - 365 * 24 * HOUR, 'evening', TZ, now)).toBe(
      'Jan 16, 2026 in the evening',
    );
  });

  it('is the day and part it was seen on, from any moment of that day, with no clock in it (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 40 * 24 * 60 }),
        fc.constantFrom(TZ, 'America/Denver', 'Europe/Helsinki'),
        fc.constantFrom(...PARTS_OF_DAY),
        (minutesAgo, zone, part) => {
          const now = at(18);
          const said = dayAndPart(now - minutesAgo * 60_000, part, zone, now);
          expect(said).toContain(part);
          expect(said).not.toMatch(/\d:\d|\bAM\b|\bPM\b|\bnoon\b/);
        },
      ),
    );
  });
});
