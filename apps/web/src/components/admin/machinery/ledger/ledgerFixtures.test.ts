import { describe, expect, test } from 'vitest';

import { EMPTY_LEDGER, FILLED_LEDGER, FILLED_RECORD, ledgerTotalsOf } from './ledgerFixtures';

describe('the shared ledger fixtures', () => {
  test('the empty ledger is nothing entered yet — no cell, no limit, null totals', () => {
    expect(EMPTY_LEDGER.season.cells).toEqual([]);
    expect(EMPTY_LEDGER.season.invoices).toEqual([]);
    expect(EMPTY_LEDGER.season.freeTiers).toEqual([]);
    expect(EMPTY_LEDGER.season.computedAt).toBeNull();
    expect(EMPTY_LEDGER.season.monthsSoFar).toEqual(['2026-07', '2026-08', '2026-09', '2026-10']);
    expect(EMPTY_LEDGER.totals).toMatchObject({ totals: null, limits: [], metersThisMonth: [] });
    expect(EMPTY_LEDGER.rates).toEqual({ prices: [], limits: [] });
  });

  test('the filled season: an invoice replaces its estimate, which stays beside it', () => {
    const flySep = FILLED_LEDGER.season.cells.find(
      (c) => c.column === 'fly' && c.month === '2026-09',
    );
    expect(flySep).toMatchObject({ counted: 'invoice', invoicedCents: 40, countedCents: 40 });
    expect(flySep?.estimateCents).not.toBeNull();
    // Two Convex bills in September add up (Ma133); Apple's year spreads to the cent (D363).
    const convexSep = FILLED_LEDGER.season.cells.find(
      (c) => c.column === 'convex' && c.month === '2026-09',
    );
    expect(convexSep?.invoicedCents).toBe(2_810);
    const apple = FILLED_LEDGER.season.cells.filter((c) => c.column === 'apple');
    expect(apple.reduce((s, c) => s + c.countedCents, 0)).toBe(9_900);
    // No Anthropic rate exists (ruling 2): its cells are invoice-only.
    expect(FILLED_LEDGER.rates.prices.map((p) => p.meter)).not.toContain('anthropic');
  });

  test('totals agree with the season, and carry today’s limits and this month’s meters', () => {
    const { totals } = FILLED_LEDGER;
    expect(totals.totals).toEqual(FILLED_LEDGER.season.totals);
    expect(totals.thisMonth.every((c) => c.month === '2026-10')).toBe(true);
    expect(totals.limits.map((l) => [l.meter, l.period])).toEqual([
      ['open-meteo', 'day'],
      ['ors', 'day'],
      ['resend', 'day'],
      ['r2', 'stored'],
    ]);
    expect(totals.metersThisMonth.map((m) => m.meter).sort()).toEqual(
      ['fly', 'open-meteo', 'ors', 'r2', 'resend'].sort(),
    );
    // The Fly change scheduled for November is in force from then, not before.
    expect(FILLED_LEDGER.rates.prices.filter((p) => p.meter === 'fly')).toHaveLength(2);
    expect(ledgerTotalsOf(FILLED_RECORD, { season: 2025 }).metersThisMonth).toEqual([]);
  });
});
