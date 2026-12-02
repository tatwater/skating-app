import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  addLedgerMonths,
  daysInLedgerMonth,
  isLedgerMeterKey,
  isLedgerMonth,
  isLedgerProviderKey,
  LEDGER_METER_KEYS,
  LEDGER_METERS,
  LEDGER_PROVIDER_KEYS,
  LEDGER_PROVIDERS,
  ledgerColumnOf,
  ledgerDayOf,
  ledgerGroupOf,
  ledgerMonthOf,
  ledgerMonthStartMs,
  ledgerMonthsFrom,
  ledgerMonthsOfSeason,
  ledgerUseOf,
} from './ledger';
import { divideHalfEven, estimateDenominator, microsToCents } from './ledgerMoney';
import { seasonOf } from './season';

describe('the providers', () => {
  test('every key has its row, keyed by itself', () => {
    for (const key of LEDGER_PROVIDER_KEYS) expect(LEDGER_PROVIDERS[key].key).toBe(key);
    expect(Object.keys(LEDGER_PROVIDERS).sort()).toEqual([...LEDGER_PROVIDER_KEYS].sort());
  });

  test('keys are ASCII and only other leaves its use and group to the invoice', () => {
    for (const key of LEDGER_PROVIDER_KEYS) {
      expect(key).toMatch(/^[A-Za-z]+$/);
      const row = LEDGER_PROVIDERS[key];
      expect(row.use === null, key).toBe(key === 'other');
      expect(row.group === null, key).toBe(key === 'other');
      if (row.use === 'tooling') expect(row.group).toBe('tooling');
      if (row.use === 'running') expect(row.group).not.toBe('tooling');
    }
  });

  test('the running providers come first, then the tooling, then Other (the column order)', () => {
    const uses = LEDGER_PROVIDER_KEYS.map((k) => LEDGER_PROVIDERS[k].use);
    const firstTooling = uses.indexOf('tooling');
    expect(uses.slice(0, firstTooling).every((u) => u === 'running')).toBe(true);
    expect(uses.slice(firstTooling, -1).every((u) => u === 'tooling')).toBe(true);
    expect(LEDGER_PROVIDER_KEYS.at(-1)).toBe('other');
  });

  test('Anthropic is tooling: only the laptop evaluation harness calls it (D361, amended)', () => {
    expect(LEDGER_PROVIDERS.anthropic).toMatchObject({ use: 'tooling', group: 'tooling' });
    expect(ledgerUseOf('anthropic')).toBe('tooling');
    expect(ledgerGroupOf('anthropic')).toBe('tooling');
    expect(LEDGER_PROVIDERS.typesafe).toMatchObject({ use: 'running', group: 'ai' });
  });

  test('Anthropic and TypeSafe are invoice-only (no meter)', () => {
    expect(LEDGER_PROVIDERS.anthropic.meters).toEqual([]);
    expect(LEDGER_PROVIDERS.typesafe.meters).toEqual([]);
  });

  test('every meter belongs to the provider that lists it, and only that one', () => {
    for (const meter of LEDGER_METER_KEYS) {
      const owners = LEDGER_PROVIDER_KEYS.filter((k) => LEDGER_PROVIDERS[k].meters.includes(meter));
      expect(owners).toEqual([LEDGER_METERS[meter].provider]);
      expect(LEDGER_METERS[meter].key).toBe(meter);
      expect(Number.isSafeInteger(LEDGER_METERS[meter].basePerUnit)).toBe(true);
    }
  });

  test('use, group and column', () => {
    expect(ledgerUseOf('convex')).toBe('running');
    expect(ledgerUseOf('zed', 'running')).toBe('tooling');
    expect(ledgerUseOf('other', 'running')).toBe('running');
    expect(ledgerUseOf('other', null)).toBe('tooling');
    expect(ledgerUseOf('other')).toBe('tooling');
    expect(ledgerGroupOf('fly')).toBe('compute');
    expect(ledgerGroupOf('other', 'running')).toBe('hosting');
    expect(ledgerGroupOf('other', 'tooling')).toBe('tooling');
    expect(ledgerColumnOf('vercel', 'ignored')).toBe('vercel');
    expect(ledgerColumnOf('other', '  Domain Renewal ', 'running')).toBe(
      'other:running:domain renewal',
    );
    // One name with two uses is two columns, each counted under its own use.
    expect(ledgerColumnOf('other', 'Domain Renewal', 'tooling')).toBe(
      'other:tooling:domain renewal',
    );
    expect(ledgerColumnOf('other')).toBe('other:tooling:');
  });

  test('the guards', () => {
    expect(isLedgerProviderKey('convex')).toBe(true);
    expect(isLedgerProviderKey('aws')).toBe(false);
    expect(isLedgerMeterKey('r2')).toBe(true);
    expect(isLedgerMeterKey('expo')).toBe(false);
  });
});

describe('the months', () => {
  test('a month key', () => {
    expect(isLedgerMonth('2026-09')).toBe(true);
    expect(isLedgerMonth('2026-13')).toBe(false);
    expect(isLedgerMonth('2026-9')).toBe(false);
    expect(() => ledgerMonthStartMs('nope')).toThrow('Not a ledger month');
  });

  test('UTC, not local', () => {
    expect(ledgerMonthOf(Date.UTC(2026, 8, 30, 23, 59))).toBe('2026-09');
    expect(ledgerMonthOf(Date.UTC(2026, 9, 1, 0, 0))).toBe('2026-10');
    expect(ledgerMonthStartMs('2026-10')).toBe(Date.UTC(2026, 9, 1));
    expect(ledgerDayOf(Date.UTC(2026, 9, 1, 13, 5))).toBe(Date.UTC(2026, 9, 1));
  });

  test('moving and counting', () => {
    expect(addLedgerMonths('2026-12', 1)).toBe('2027-01');
    expect(addLedgerMonths('2027-01', -1)).toBe('2026-12');
    expect(addLedgerMonths('2026-07', 11)).toBe('2027-06');
    expect(daysInLedgerMonth('2028-02')).toBe(29);
    expect(daysInLedgerMonth('2027-02')).toBe(28);
    expect(daysInLedgerMonth('2026-09')).toBe(30);
    expect(ledgerMonthsFrom('2026-11', '2027-02')).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
    expect(ledgerMonthsFrom('2027-02', '2026-11')).toEqual([]);
  });

  test("a season's months are July through June and all fall in that season", () => {
    const months = ledgerMonthsOfSeason(2026);
    expect(months[0]).toBe('2026-07');
    expect(months[11]).toBe('2027-06');
    expect(months).toHaveLength(12);
    for (const m of months) expect(seasonOf(ledgerMonthStartMs(m))).toBe(2026);
  });

  test('moving there and back is the identity', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2000, max: 2100 }),
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: -400, max: 400 }),
        (y, m, n) => {
          const month = `${y}-${String(m).padStart(2, '0')}`;
          expect(addLedgerMonths(addLedgerMonths(month, n), -n)).toBe(month);
          expect(ledgerMonthOf(ledgerMonthStartMs(addLedgerMonths(month, n)))).toBe(
            addLedgerMonths(month, n),
          );
        },
      ),
    );
  });
});

describe('the integer money helpers', () => {
  test('half to even', () => {
    expect(divideHalfEven(5, 2)).toBe(2);
    expect(divideHalfEven(7, 2)).toBe(4);
    expect(divideHalfEven(6, 4)).toBe(2);
    expect(divideHalfEven(0, 3)).toBe(0);
    expect(microsToCents(15_000)).toBe(2);
    expect(microsToCents(25_000)).toBe(2);
    expect(microsToCents(25_001)).toBe(3);
  });

  test('refuses what an integer cannot hold exactly', () => {
    expect(() => divideHalfEven(-1, 2)).toThrow();
    expect(() => divideHalfEven(1.5, 2)).toThrow();
    expect(() => divideHalfEven(Number.MAX_SAFE_INTEGER + 1, 2)).toThrow();
    expect(() => divideHalfEven(1, 0)).toThrow();
  });

  test('never more than half a unit from the exact quotient', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e12 }), fc.integer({ min: 1, max: 1e6 }), (n, d) => {
        expect(Math.abs(divideHalfEven(n, d) - n / d)).toBeLessThanOrEqual(0.5 + 1e-9);
      }),
    );
  });

  test('a level meter divides by its days, a sum meter does not', () => {
    expect(estimateDenominator('fly', '2026-09')).toBe(60_000 * 10_000);
    expect(estimateDenominator('r2', '2026-09')).toBe(1_000_000_000 * 10_000 * 30);
  });
});
