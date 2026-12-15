import { describe, expect, it } from 'vitest';
import { hudBytes, hudClock, hudDay, hudStamp, hudWhen, STAFF_TIME_ZONE } from './stamp';

// Tue, Dec 8 2026, 23:12 UTC = 6:12 pm in New York (EST).
const DEC_8 = Date.UTC(2026, 11, 8, 23, 12);
// Wed, Jul 15 2026, 16:05 UTC = 12:05 pm in New York (EDT).
const JUL_15 = Date.UTC(2026, 6, 15, 16, 5);

describe('email times', () => {
  it('stamps the meta line in 24-hour time with the zone', () => {
    expect(hudStamp(DEC_8, STAFF_TIME_ZONE)).toBe('08 DEC 2026 · 18:12 EST');
    expect(hudStamp(JUL_15, STAFF_TIME_ZONE)).toBe('15 JUL 2026 · 12:05 EDT');
  });

  it('writes a sentence time the way a person says it', () => {
    expect(hudWhen(DEC_8, STAFF_TIME_ZONE)).toBe('Tue, Dec 8, 6:12 pm');
    expect(hudWhen(JUL_15, 'America/Chicago')).toBe('Wed, Jul 15, 11:05 am');
  });

  it('writes a clock time alone', () => {
    expect(hudClock(DEC_8, STAFF_TIME_ZONE)).toBe('6:12 pm');
  });

  it('crosses midnight in the reader’s zone, not UTC', () => {
    // 03:30 UTC Dec 9 is still Dec 8 in New York.
    expect(hudStamp(Date.UTC(2026, 11, 9, 3, 30), STAFF_TIME_ZONE)).toBe('08 DEC 2026 · 22:30 EST');
  });

  it('writes a day alone and a file size', () => {
    expect(hudDay(DEC_8, STAFF_TIME_ZONE)).toBe('Tue, Dec 8');
    expect(hudBytes(12)).toBe('12 B');
    expect(hudBytes(-3)).toBe('0 B');
    expect(hudBytes(310_400)).toBe('310 KB');
    expect(hudBytes(4_200_000)).toBe('4.2 MB');
    expect(hudBytes(999_800)).toBe('1.0 MB');
    expect(hudBytes(999_400)).toBe('999 KB');
  });
});
