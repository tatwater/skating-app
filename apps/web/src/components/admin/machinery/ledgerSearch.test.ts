import fc from 'fast-check';
import { describe, expect, test } from 'vitest';

import {
  LEDGER_PATH,
  ledgerCellOf,
  ledgerHref,
  ledgerRateRefOf,
  ledgerSeasonOf,
  splitRateRef,
  validateLedgerSearch,
} from './ledgerSearch';

describe('validateLedgerSearch', () => {
  test('an empty search is the page as it opens', () => {
    expect(validateLedgerSearch({})).toEqual({});
  });

  test('a season, as a number or the URL’s string', () => {
    expect(validateLedgerSearch({ season: 2025 })).toEqual({ season: 2025 });
    expect(validateLedgerSearch({ season: '2025' })).toEqual({ season: 2025 });
    for (const bad of [2025.5, 'x', '', -1, 9999, null, {}]) {
      expect(ledgerSeasonOf(bad)).toBeNull();
    }
  });

  test('Add an invoice keeps its prefill; an invoice id opens it; anything else is dropped', () => {
    expect(validateLedgerSearch({ invoice: 'new', provider: 'vercel', month: '2026-08' })).toEqual({
      invoice: 'new',
      provider: 'vercel',
      month: '2026-08',
    });
    expect(validateLedgerSearch({ invoice: 'new', provider: 'nope', month: '2026-13' })).toEqual({
      invoice: 'new',
    });
    expect(validateLedgerSearch({ invoice: 'k57abc123' })).toEqual({ invoice: 'k57abc123' });
    // A prefill means nothing without `new`.
    expect(validateLedgerSearch({ invoice: 'k57abc123', provider: 'fly' })).toEqual({
      invoice: 'k57abc123',
    });
    for (const bad of ['', 'NEW', 'a/b', 'x'.repeat(65), 7]) {
      expect(validateLedgerSearch({ invoice: bad })).toEqual({});
    }
  });

  test('a cell narrows the list only while no invoice is open', () => {
    expect(validateLedgerSearch({ cell: '2026-09.convex' })).toEqual({ cell: '2026-09.convex' });
    expect(validateLedgerSearch({ cell: '2026-09.other:running:my.domain' })).toEqual({
      cell: '2026-09.other:running:my.domain',
    });
    expect(validateLedgerSearch({ cell: '2026-09.convex', invoice: 'new' })).toEqual({
      invoice: 'new',
    });
    expect(ledgerCellOf('2026-09.other:running:my.domain')).toEqual({
      month: '2026-09',
      column: 'other:running:my.domain',
    });
    for (const bad of ['2026-09', '2026-9.convex', '2026-09.', 'convex', 3]) {
      expect(ledgerCellOf(bad)).toBeNull();
    }
  });

  test('a rate opens only with the Rates sheet', () => {
    expect(validateLedgerSearch({ rates: '1', rate: 'fly.price' })).toEqual({
      rates: true,
      rate: 'fly.price',
    });
    expect(validateLedgerSearch({ rates: true, rate: 'open-meteo.limit' })).toEqual({
      rates: true,
      rate: 'open-meteo.limit',
    });
    expect(validateLedgerSearch({ rate: 'fly.price' })).toEqual({});
    expect(validateLedgerSearch({ rates: '0' })).toEqual({});
    for (const bad of ['fly', 'fly.cost', 'anthropic.price', 'fly.price.x', 1]) {
      expect(ledgerRateRefOf(bad)).toBeNull();
    }
    expect(splitRateRef('open-meteo.limit')).toEqual({ meter: 'open-meteo', kind: 'limit' });
  });
});

describe('ledgerHref', () => {
  test('the page alone, then each piece of its search', () => {
    expect(ledgerHref()).toBe(LEDGER_PATH);
    expect(ledgerHref({ invoice: 'new', provider: 'fly', month: '2026-10' })).toBe(
      `${LEDGER_PATH}?invoice=new&provider=fly&month=2026-10`,
    );
    expect(ledgerHref({ season: 2025, rates: true, rate: 'r2.limit' })).toBe(
      `${LEDGER_PATH}?season=2025&rates=1&rate=r2.limit`,
    );
  });

  test('what it writes reads back as itself', () => {
    const search = fc.record(
      {
        season: fc.integer({ min: 1990, max: 2110 }),
        invoice: fc.oneof(fc.constant('new'), fc.stringMatching(/^[a-z0-9]{1,8}$/), fc.string()),
        provider: fc.constantFrom('fly', 'convex', 'other', 'nope'),
        month: fc.constantFrom('2026-07', '2026-13', 'x'),
        cell: fc.constantFrom('2026-09.convex', 'bad'),
        rates: fc.constant(true as const),
        rate: fc.constantFrom('fly.price', 'r2.limit', 'nope.price'),
      },
      { requiredKeys: [] },
    );
    fc.assert(
      fc.property(search, (raw) => {
        const valid = validateLedgerSearch(raw);
        const url = new URL(ledgerHref(valid), 'https://x.test');
        expect(url.pathname).toBe(LEDGER_PATH);
        expect(validateLedgerSearch(Object.fromEntries(url.searchParams))).toEqual(valid);
      }),
    );
  });
});
