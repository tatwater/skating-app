import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { EMPTY_LEDGER, FILLED_LEDGER } from '../ledger/ledgerFixtures';
import { centsWords, changedWhen, LEDGER_TAIL_EMPTY, ledgerLaneTail } from './ledgerFrame';

describe('changedWhen', () => {
  const NOW = Date.UTC(2026, 9, 14, 14);
  it('a time when the rollup last changed a month today, a day and a time before today', () => {
    expect(changedWhen(Date.UTC(2026, 9, 14, 2, 10), NOW, 'UTC')).toBe('02:10');
    // A quiet month keeps an older time: never passed off as today's.
    expect(changedWhen(Date.UTC(2026, 9, 11, 23, 5), NOW, 'UTC')).toBe('Oct 11, 23:05');
  });

  it('reads the day in the viewer’s zone', () => {
    // 02:10 UTC on the 14th is still the 13th in New York.
    expect(changedWhen(Date.UTC(2026, 9, 14, 2, 10), NOW, 'America/New_York')).toBe(
      'Oct 13, 22:10',
    );
  });
});

describe('centsWords', () => {
  it('writes whole cents as dollars, two places', () => {
    expect(centsWords(0)).toBe('$0.00');
    expect(centsWords(5)).toBe('$0.05');
    expect(centsWords(7_580)).toBe('$75.80');
    expect(centsWords(123_456)).toBe('$1,234.56');
    expect(centsWords(-310)).toBe('-$3.10');
  });

  it('round-trips every whole number of cents exactly (no float in between)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), (cents) => {
        const words = centsWords(cents);
        expect(words).toMatch(/^\$\d{1,3}(,\d{3})*\.\d{2}$/);
        expect(BigInt(words.replace(/[$,.]/g, ''))).toBe(BigInt(cents));
      }),
    );
  });

  it('refuses anything that isn’t whole cents', () => {
    expect(() => centsWords(1.5)).toThrow();
    expect(() => centsWords(Number.NaN)).toThrow();
  });
});

describe('the Cost ledger lane’s tail', () => {
  it('draws nothing while the read isn’t held (loading, failed, withheld)', () => {
    expect(ledgerLaneTail(undefined)).toBeUndefined();
  });

  it('an empty ledger reads nothing yet — never $0.00', () => {
    const tail = ledgerLaneTail(EMPTY_LEDGER.totals);
    expect(tail).toEqual({ word: LEDGER_TAIL_EMPTY, tone: 'default' });
    expect(tail?.word).not.toMatch(/\$|0/);
  });

  it('a filled season reads its dollars so far, quiet', () => {
    const counted = FILLED_LEDGER.totals.totals?.countedCents ?? -1;
    expect(counted).toBeGreaterThan(0);
    expect(ledgerLaneTail(FILLED_LEDGER.totals)).toEqual({
      word: centsWords(counted),
      tone: 'default',
    });
  });

  it('a truncated season says its figure is a floor, amber', () => {
    const counted = FILLED_LEDGER.totals.totals?.countedCents ?? -1;
    expect(ledgerLaneTail({ ...FILLED_LEDGER.totals, invoicesTruncated: true })).toEqual({
      word: `at least ${centsWords(counted)}`,
      tone: 'warn',
    });
  });
});
