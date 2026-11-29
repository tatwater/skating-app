import { describe, expect, test } from 'vitest';

import type { LedgerLimitView } from './ledger/ledgerTypes';
import { LIMIT_MEASURED_AGAINST, limitOf, limitUnits, measuredAgainst } from './ledgerLimits';

const openMeteo: LedgerLimitView = { meter: 'open-meteo', limitBase: 100_000, period: 'day' };
const r2: LedgerLimitView = { meter: 'r2', limitBase: 10_000_000_000, period: 'stored' };

describe('ledgerLimits', () => {
  test('a meter with no typed limit has none — never a constant', () => {
    expect(limitOf(undefined, 'open-meteo')).toBeNull();
    expect(limitOf([], 'ors')).toBeNull();
    expect(limitOf([openMeteo, r2], 'ors')).toBeNull();
    expect(limitOf([openMeteo, r2], 'r2')).toBe(r2);
  });

  test('a limit in its meter’s units: tenths to weighted calls, bytes to GB', () => {
    expect(limitUnits(openMeteo)).toBe(10_000);
    expect(limitUnits(r2)).toBe(10);
    expect(limitUnits({ meter: 'fly', limitBase: 60_000 * 500 })).toBe(500);
  });

  test('each period is measured against its own figure; a minute or an hour against none', () => {
    const figures = { today: 1_940, month: 57_800, stored: 2.4 };
    expect(measuredAgainst(openMeteo, figures)).toBe(1_940);
    expect(measuredAgainst({ ...openMeteo, period: 'month' }, figures)).toBe(57_800);
    expect(measuredAgainst(r2, figures)).toBe(2.4);
    expect(measuredAgainst({ ...openMeteo, period: 'minute' }, figures)).toBeNull();
    expect(measuredAgainst({ ...openMeteo, period: 'hour' }, figures)).toBeNull();
    expect(measuredAgainst(openMeteo, { month: 3 })).toBeNull();
    expect(measuredAgainst(openMeteo, { today: null })).toBeNull();
    expect(Object.keys(LIMIT_MEASURED_AGAINST).sort()).toEqual(
      ['day', 'hour', 'minute', 'month', 'stored'].sort(),
    );
  });
});
