import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { OPEN_METEO_PAID_TRIGGER_PER_DAY } from './openMeteoQuota';
import { formatCalls, meterRunRefusal } from './openMeteoRunCost';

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

describe('meterRunRefusal (the trigger, D158)', () => {
  it('says the meter and the cost in plain words', () => {
    expect(meterRunRefusal(4_210, 3_650)).toBe(
      'Open-Meteo has counted 4,210 weighted calls today, and this run would add about 3,650. That would pass the 7,000 a day we try to stay under.',
    );
    expect(meterRunRefusal(7_120.4, 0)).toBe(
      'Open-Meteo has already counted 7,120 weighted calls today, past the 7,000 a day we try to stay under.',
    );
    expect(meterRunRefusal(7_500, 12)).toMatch(/^Open-Meteo has already counted 7,500/);
    // Just past the trigger reads past it, never "7,000 … past the 7,000".
    expect(meterRunRefusal(7_000.4, 0)).toMatch(/^Open-Meteo has already counted 7,001 /);
  });

  it('lets a run through up to the trigger, and never judges a job that spends nothing here', () => {
    expect(meterRunRefusal(3_350, 3_650)).toBeNull();
    expect(meterRunRefusal(0, 0)).toBeNull();
    expect(meterRunRefusal(9_999, null)).toBeNull();
    expect(meterRunRefusal(3_000, 3_650)).toBeNull();
    expect(meterRunRefusal(3_351, 3_650)).not.toBeNull();
  });

  // Mutation-checked: `>` → `>=` in the comparison fails the exact-trigger case; dropping the `null`
  // early return fails the null property.
  it('refuses exactly when the sum passes the trigger (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 20_000, noNaN: true }),
        fc.option(fc.double({ min: 0, max: 20_000, noNaN: true }), { nil: null }),
        (today, cost) => {
          const said = meterRunRefusal(today, cost);
          const refused = cost !== null && today + cost > OPEN_METEO_PAID_TRIGGER_PER_DAY;
          expect(said !== null).toBe(refused);
          if (said !== null) {
            expect(said).toContain(formatCalls(today));
            expect(said).toContain('7,000');
            expect(said).not.toMatch(/safe|skate|ice/i);
          }
        },
      ),
    );
  });
});
