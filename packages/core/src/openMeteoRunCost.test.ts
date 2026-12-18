import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { OPEN_METEO_PAID_TRIGGER_PER_DAY } from './openMeteoQuota';
import {
  formatCalls,
  meterRunRefusal,
  RUN_NOW_BEFORE_FIXED_MS,
  RUN_NOW_DUE_SOON,
  runNowDueSoonRefusal,
} from './openMeteoRunCost';
import { OPEN_METEO_REPAIR_LINE } from './rateLimits';

describe('formatCalls', () => {
  it('rounds and groups by thousands', () => {
    expect(formatCalls(0)).toBe('0');
    expect(formatCalls(999.4)).toBe('999');
    expect(formatCalls(3_650.2)).toBe('3,650');
    expect(formatCalls(1_234_567)).toBe('1,234,567');
    expect(formatCalls(-4)).toBe('0');
    expect(formatCalls(Number.NaN)).toBe('0');
  });
});

describe('meterRunRefusal (the repair line, D158, B07-2)', () => {
  const why =
    'Runs by hand stop at 6,000 of the 7,000 a day we try to stay under, so the last 1,000 is left for people looking up weather.';

  it('says the meter, the cost and why the line sits below the trigger', () => {
    expect(OPEN_METEO_REPAIR_LINE).toBe(6_000);
    expect(OPEN_METEO_PAID_TRIGGER_PER_DAY).toBe(7_000);
    expect(meterRunRefusal(4_210, 3_650)).toBe(
      `Open-Meteo has counted 4,210 weighted calls today, and this run would add about 3,650. ${why}`,
    );
    expect(meterRunRefusal(6_120.4, 0)).toBe(
      `Open-Meteo has already counted 6,120 weighted calls today. ${why}`,
    );
    expect(meterRunRefusal(7_500, 12)).toMatch(/^Open-Meteo has already counted 7,500/);
    // Just past the line reads past it, never "6,000 … stop at 6,000".
    expect(meterRunRefusal(6_000.4, 0)).toMatch(/^Open-Meteo has already counted 6,001 /);
  });

  it('lets a run through up to the line, and never judges a job that spends nothing here', () => {
    expect(meterRunRefusal(2_350, 3_650)).toBeNull();
    expect(meterRunRefusal(0, 0)).toBeNull();
    expect(meterRunRefusal(9_999, null)).toBeNull();
    expect(meterRunRefusal(6_000, 0)).toBeNull();
    expect(meterRunRefusal(2_351, 3_650)).not.toBeNull();
    // A press the old trigger let through now stops at the line.
    expect(meterRunRefusal(3_350, 3_650)).not.toBeNull();
  });

  // Mutation-checked: `>` → `>=` in the comparison fails the exact-line case; dropping the `null`
  // early return fails the null property.
  it('refuses exactly when the sum passes the line (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 20_000, noNaN: true }),
        fc.option(fc.double({ min: 0, max: 20_000, noNaN: true }), { nil: null }),
        (today, cost) => {
          const said = meterRunRefusal(today, cost);
          const refused = cost !== null && today + cost > OPEN_METEO_REPAIR_LINE;
          expect(said !== null).toBe(refused);
          if (said !== null) {
            expect(said).toContain(formatCalls(today));
            expect(said).toContain('6,000');
            expect(said).toContain('7,000');
            expect(said).not.toMatch(/safe|skate|ice/i);
          }
        },
      ),
    );
  });
});

describe('runNowDueSoonRefusal (a press just before a fixed time, Ma51)', () => {
  const MIN = 60_000;
  const DAY = 24 * 60 * MIN;
  const append = { daily: { hourUTC: 7, minuteUTC: 0 } };
  const seven = Date.UTC(2026, 11, 14, 7, 0);

  it('refuses at 30 and 29 minutes before, not at 31', () => {
    expect(RUN_NOW_BEFORE_FIXED_MS).toBe(30 * MIN);
    expect(runNowDueSoonRefusal(append, seven - 31 * MIN)).toBeNull();
    expect(runNowDueSoonRefusal(append, seven - 30 * MIN - 1)).toBeNull();
    expect(runNowDueSoonRefusal(append, seven - 30 * MIN)).toBe(RUN_NOW_DUE_SOON);
    expect(runNowDueSoonRefusal(append, seven - 29 * MIN)).toBe(RUN_NOW_DUE_SOON);
  });

  it('stays refused through the last minute before the time (inside the early-tick slack)', () => {
    expect(runNowDueSoonRefusal(append, seven - 30_000)).toBe(RUN_NOW_DUE_SOON);
    expect(runNowDueSoonRefusal(append, seven - 1)).toBe(RUN_NOW_DUE_SOON);
  });

  it('lets a press through once the time has come: the next one is tomorrow', () => {
    expect(runNowDueSoonRefusal(append, seven)).toBeNull();
    expect(runNowDueSoonRefusal(append, seven + 1)).toBeNull();
    expect(runNowDueSoonRefusal(append, seven + 5 * MIN)).toBeNull();
  });

  it('never refuses an interval job', () => {
    expect(runNowDueSoonRefusal({ every: 60 * MIN }, seven - MIN)).toBeNull();
    expect(runNowDueSoonRefusal({ every: 15 * MIN }, seven)).toBeNull();
  });

  it('reads across midnight UTC', () => {
    const midnight = { daily: { hourUTC: 0, minuteUTC: 10 } };
    const late = Date.UTC(2026, 11, 14, 23, 45);
    expect(runNowDueSoonRefusal(midnight, late)).toBe(RUN_NOW_DUE_SOON); // 25 minutes before 00:10
    expect(runNowDueSoonRefusal(midnight, Date.UTC(2026, 11, 14, 23, 39))).toBeNull(); // 31
    expect(runNowDueSoonRefusal(midnight, Date.UTC(2026, 11, 15, 0, 10))).toBeNull();
    // A weekly job on Sunday 00:00, pressed Saturday 23:40.
    const sunday = { weekly: { dayOfWeek: 0, hourUTC: 0, minuteUTC: 0 } };
    expect(runNowDueSoonRefusal(sunday, Date.UTC(2026, 11, 19, 23, 40))).toBe(RUN_NOW_DUE_SOON);
    expect(runNowDueSoonRefusal(sunday, Date.UTC(2026, 11, 18, 23, 40))).toBeNull();
  });

  it('never refuses on a clock it cannot read', () => {
    expect(runNowDueSoonRefusal(append, Number.NaN)).toBeNull();
  });

  it('says nothing about the ice, and no clock time', () => {
    expect(RUN_NOW_DUE_SOON).not.toMatch(/\b(ice|frozen|safe|skat)/i);
    expect(RUN_NOW_DUE_SOON).not.toMatch(/\d/);
  });

  // Mutation-checked: `<=` → `<` fails the exactly-thirty case; dropping the slack fails the last
  // minute's.
  it('refuses exactly when the next fixed time is at most half an hour ahead (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 23 }),
        fc.integer({ min: 0, max: 59 }),
        fc.integer({ min: 0, max: 2 * DAY - 1 }),
        (hourUTC, minuteUTC, offset) => {
          const now = Date.UTC(2026, 11, 14) + offset;
          const d = new Date(now);
          let next = Date.UTC(
            d.getUTCFullYear(),
            d.getUTCMonth(),
            d.getUTCDate(),
            hourUTC,
            minuteUTC,
          );
          if (next <= now) next += DAY;
          const refused = runNowDueSoonRefusal({ daily: { hourUTC, minuteUTC } }, now) !== null;
          expect(refused).toBe(next - now <= RUN_NOW_BEFORE_FIXED_MS);
        },
      ),
    );
  });
});
