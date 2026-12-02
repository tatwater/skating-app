import {
  LEDGER_INVOICE_MAX_CENTS,
  LEDGER_MAX_PRICE_MICROS,
  LEDGER_METER_KEYS,
  LEDGER_METERS,
  spreadInvoice,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';

import { centsWords } from '../../frame/ledgerFrame';
import { LEDGER_NOW, ledgerHistoryLine, ledgerInvoice, ledgerRate } from '../ledgerFixtures';
import {
  centsToTyped,
  changedThisSeason,
  dayOfInput,
  draftOfInvoice,
  formatLimit,
  formatMicros,
  historyFacts,
  type InvoiceDraft,
  inputOfDay,
  invoiceArgsOf,
  limitToTyped,
  microsToTyped,
  monthOpen,
  newInvoiceDraft,
  newRateDraft,
  parseCents,
  parseLimitBase,
  parseMicros,
  previewArgsOf,
  rateArgsOf,
  rateDayOpen,
  rateRows,
  seasonFraction,
  seasonOfMonth,
  spreadRuns,
} from './sheetModel';
import { fieldsWords, repricedLine, spreadLine } from './sheetWords';

const NOW = LEDGER_NOW; // 14 Oct 2026, 14:00 UTC
const DAY = 86_400_000;

/** A whole-dollar part as typed: plain or grouped in threes by commas. */
const typedWhole = (n: number, grouped: boolean) =>
  grouped ? n.toLocaleString('en-US') : String(n);

/** The exact value a typed figure means, computed with bigint (never a float). */
const exactly = (whole: number, frac: string, decimals: number) =>
  BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0');

describe('an invoice’s amount: dollars typed, integer cents sent', () => {
  test.each([
    ['12', 1_200],
    ['12.5', 1_250],
    ['12.50', 1_250],
    ['$12.50', 1_250],
    ['$ 12.50', 1_250],
    ['1,234.56', 123_456],
    ['  0.29 ', 29],
    ['0.01', 1],
    ['.5', 50],
    ['12.', 1_200],
    ['100,000', 10_000_000],
    ['100000.00', 10_000_000],
    ['007.10', 710],
  ])('%s is %i cents', (typed, cents) => {
    expect(parseCents(typed)).toEqual({ ok: true, value: cents });
  });

  test.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['12.345', 'decimals'],
    ['0.001', 'decimals'],
    ['-5', 'negative'],
    ['$-5.00', 'negative'],
    ['−5', 'negative'],
    ['0', 'range'],
    ['0.00', 'range'],
    ['100,000.01', 'range'],
    ['1000000', 'range'],
    ['99999999999999999999', 'range'],
    ['12,34', 'format'],
    ['1,2345', 'format'],
    ['12a', 'format'],
    ['1e3', 'format'],
    ['.', 'format'],
    ['$', 'format'],
    ['12.5.0', 'format'],
    ['Infinity', 'format'],
  ])('%j is refused (%s)', (typed, why) => {
    expect(parseCents(typed)).toEqual({ ok: false, why });
  });

  test('every valid figure parses to exactly its cents, written any way he would', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 100_000 }),
        fc.stringMatching(/^\d{0,2}$/),
        fc.boolean(),
        fc.boolean(),
        (whole, frac, grouped, sign) => {
          const typed = `${sign ? '$' : ''}${typedWhole(whole, grouped)}${frac === '' ? '' : `.${frac}`}`;
          const want = exactly(whole, frac, 2);
          const got = parseCents(typed);
          if (want < 1n || want > BigInt(LEDGER_INVOICE_MAX_CENTS)) {
            expect(got).toEqual({ ok: false, why: 'range' });
          } else {
            expect(got).toEqual({ ok: true, value: Number(want) });
            if (got.ok) expect(Number.isSafeInteger(got.value)).toBe(true);
          }
        },
      ),
      { numRuns: 2_000 },
    );
  });

  test('cents round-trip through what Edit prefills and what a figure shows', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: LEDGER_INVOICE_MAX_CENTS }), (cents) => {
        expect(parseCents(centsToTyped(cents))).toEqual({ ok: true, value: cents });
        expect(parseCents(centsWords(cents))).toEqual({ ok: true, value: cents });
      }),
      { numRuns: 2_000 },
    );
  });

  test('a float multiplication would get these wrong; the parser never does', () => {
    // parseFloat('0.29') * 100 is 28.999999999999996; '1.005' has too many decimals anyway.
    for (const [typed, cents] of [
      ['0.29', 29],
      ['0.57', 57],
      ['1.15', 115],
      ['4.35', 435],
      ['1,234.35', 123_435],
    ] as const) {
      expect(parseCents(typed)).toEqual({ ok: true, value: cents });
    }
  });

  test('three decimals, or any junk, never become an amount', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 12 }), (s) => {
        const got = parseCents(s);
        if (got.ok) {
          expect(Number.isSafeInteger(got.value)).toBe(true);
          expect(got.value).toBeGreaterThanOrEqual(1);
          expect(got.value).toBeLessThanOrEqual(LEDGER_INVOICE_MAX_CENTS);
          expect(s).toMatch(/^\s*\$?\s*(\d{1,3}(,\d{3})+|\d*)(\.\d{0,2})?\s*$/);
        }
      }),
      { numRuns: 3_000 },
    );
  });
});

describe('a price per unit: dollars typed, integer micro-dollars sent', () => {
  test.each([
    ['0.0032', 3_200],
    ['$0.0035', 3_500],
    ['2', 2_000_000],
    ['0', 0],
    ['0.000001', 1],
    ['10,000', LEDGER_MAX_PRICE_MICROS],
    ['0.015', 15_000],
  ])('%s is %i micro-dollars', (typed, micros) => {
    expect(parseMicros(typed)).toEqual({ ok: true, value: micros });
  });

  test.each([
    ['0.0000001', 'decimals'],
    ['10,000.000001', 'range'],
    ['-0.01', 'negative'],
    ['', 'empty'],
    ['abc', 'format'],
  ])('%j is refused (%s)', (typed, why) => {
    expect(parseMicros(typed)).toEqual({ ok: false, why });
  });

  test('every valid figure parses to exactly its micro-dollars', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000 }),
        fc.stringMatching(/^\d{0,6}$/),
        fc.boolean(),
        (whole, frac, grouped) => {
          const typed = `${typedWhole(whole, grouped)}${frac === '' ? '' : `.${frac}`}`;
          const want = exactly(whole, frac, 6);
          const got = parseMicros(typed);
          if (want > BigInt(LEDGER_MAX_PRICE_MICROS)) {
            expect(got).toEqual({ ok: false, why: 'range' });
          } else expect(got).toEqual({ ok: true, value: Number(want) });
        },
      ),
      { numRuns: 2_000 },
    );
  });

  test('micro-dollars round-trip through the form and the figure', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: LEDGER_MAX_PRICE_MICROS }), (micros) => {
        expect(parseMicros(microsToTyped(micros))).toEqual({ ok: true, value: micros });
        expect(parseMicros(formatMicros(micros))).toEqual({ ok: true, value: micros });
      }),
      { numRuns: 2_000 },
    );
  });

  test('a price shows as many decimals as it needs, at least two', () => {
    expect(formatMicros(3_200)).toBe('$0.0032');
    expect(formatMicros(2_000_000)).toBe('$2.00');
    expect(formatMicros(0)).toBe('$0.00');
    expect(formatMicros(1_234_500_000)).toBe('$1,234.50');
  });
});

describe('a limit: whole units typed, base units sent', () => {
  test('each meter scales by its base, exactly', () => {
    expect(parseLimitBase('10,000', 'open-meteo')).toEqual({ ok: true, value: 100_000 });
    expect(parseLimitBase('10', 'r2')).toEqual({ ok: true, value: 10_000_000_000 });
    expect(parseLimitBase('600', 'fly')).toEqual({ ok: true, value: 36_000_000 });
    expect(parseLimitBase('2000', 'ors')).toEqual({ ok: true, value: 2_000 });
  });
  test.each([
    ['0', 'range'],
    ['000', 'range'],
    ['2.5', 'decimals'],
    ['-1', 'negative'],
    ['', 'empty'],
    ['1,00', 'format'],
    ['99999999999999', 'range'],
  ])('%j is refused (%s)', (typed, why) => {
    expect(parseLimitBase(typed, 'r2')).toEqual({ ok: false, why });
  });
  test('every whole number round-trips through the form for every meter', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.constantFrom(...LEDGER_METER_KEYS),
        (units, meter) => {
          const base = units * LEDGER_METERS[meter].basePerUnit;
          expect(parseLimitBase(limitToTyped(base, meter), meter)).toEqual({
            ok: true,
            value: base,
          });
          expect(parseLimitBase(formatLimit(base, meter), meter)).toEqual({
            ok: true,
            value: base,
          });
        },
      ),
    );
  });
});

describe('months and days', () => {
  test('a bill can’t start after this month, nor before 2000', () => {
    expect(monthOpen('2026-10', NOW)).toBe(true);
    expect(monthOpen('2026-11', NOW)).toBe(false);
    expect(monthOpen('2000-01', NOW)).toBe(true);
    expect(monthOpen('1999-12', NOW)).toBe(false);
  });
  test('a season starts in July', () => {
    expect(seasonOfMonth('2026-07')).toBe(2026);
    expect(seasonOfMonth('2026-06')).toBe(2025);
  });
  test('a rate day is a real UTC day within a year of today', () => {
    expect(dayOfInput('2026-10-01')).toBe(Date.UTC(2026, 9, 1));
    expect(dayOfInput('2026-02-30')).toBeNull();
    expect(dayOfInput('soon')).toBeNull();
    expect(inputOfDay(Date.UTC(2026, 9, 1))).toBe('2026-10-01');
    const today = Date.UTC(2026, 9, 14);
    expect(rateDayOpen(today + 365 * DAY, NOW)).toBe(true);
    expect(rateDayOpen(today + 366 * DAY, NOW)).toBe(false);
    expect(rateDayOpen(Date.UTC(1999, 11, 31), NOW)).toBe(false);
    expect(rateDayOpen(today + 1, NOW)).toBe(false);
  });
  test('the season track clamps to the season', () => {
    expect(seasonFraction(Date.UTC(2026, 6, 1), 2026)).toBe(0);
    expect(seasonFraction(Date.UTC(2027, 6, 1), 2026)).toBe(1);
    expect(seasonFraction(Date.UTC(2020, 0, 1), 2026)).toBe(0);
  });
});

describe('the spread is core’s, said in words', () => {
  test('the line’s runs add up to exactly what core spreads', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: LEDGER_INVOICE_MAX_CENTS }),
        fc.integer({ min: 1, max: 36 }),
        (cents, months) => {
          const runs = spreadRuns(cents, months, '2026-09');
          const core = spreadInvoice({
            id: 'x',
            provider: 'convex',
            otherName: null,
            otherUse: null,
            month: '2026-09',
            monthsCovered: months,
            amountCents: cents,
          });
          expect(runs.flatMap((r) => Array<number>(r.months).fill(r.cents))).toEqual(
            core.map((p) => p.cents),
          );
          expect(runs.reduce((s, r) => s + r.cents * r.months, 0)).toBe(cents);
        },
      ),
    );
  });
  test('$99.99 over 12: three months at $8.34, nine at $8.33', () => {
    expect(spreadLine(spreadRuns(9_999, 12, '2026-11'))).toBe(
      'Spread over Nov 2026 to Oct 2027: three months at $8.34, nine at $8.33.',
    );
    expect(spreadLine(spreadRuns(1_200, 12, '2026-07'))).toBe(
      'Spread over Jul 2026 to Jun 2027: $1.00 a month.',
    );
    expect(spreadLine(spreadRuns(1_200, 1, '2026-07'))).toBeNull();
  });
});

describe('the invoice form’s draft', () => {
  const ok: InvoiceDraft = {
    provider: 'convex',
    otherName: '',
    otherUse: null,
    month: '2026-09',
    amount: '25',
    monthsCovered: 1,
    number: ' CVX-1 ',
    note: '',
  };
  test('sends what was typed, trimmed, in cents', () => {
    expect(invoiceArgsOf(ok, NOW)).toEqual({
      ok: true,
      args: {
        provider: 'convex',
        month: '2026-09',
        monthsCovered: 1,
        amountCents: 2_500,
        number: 'CVX-1',
      },
    });
  });
  test('an Other bill sends its name and use; a listed one never does', () => {
    expect(
      invoiceArgsOf({ ...ok, provider: 'other', otherName: ' Domain ', otherUse: 'running' }, NOW),
    ).toMatchObject({ ok: true, args: { otherName: 'Domain', otherUse: 'running' } });
    expect(invoiceArgsOf({ ...ok, otherName: 'x', otherUse: 'tooling' }, NOW)).toMatchObject({
      ok: true,
      args: expect.not.objectContaining({ otherName: 'x' }),
    });
  });
  test.each([
    [{ provider: null }, 'provider'],
    [{ provider: 'other', otherName: ' ' }, 'otherName'],
    [{ provider: 'other', otherName: 'x'.repeat(61), otherUse: 'running' }, 'otherName'],
    [{ provider: 'other', otherName: 'Domain' }, 'otherUse'],
    [{ month: '2026-11' }, 'month'],
    [{ month: null }, 'month'],
    [{ amount: '12.345' }, 'amount'],
    [{ amount: '' }, 'amount'],
    [{ monthsCovered: 0 }, 'monthsCovered'],
    [{ monthsCovered: 37 }, 'monthsCovered'],
    [{ monthsCovered: 1.5 }, 'monthsCovered'],
    [{ monthsCovered: null }, 'monthsCovered'],
    [{ number: 'x'.repeat(61) }, 'number'],
    [{ note: 'x'.repeat(501) }, 'note'],
  ] as [Partial<InvoiceDraft>, string][])('%j holds Save back (%s)', (over, blocker) => {
    expect(invoiceArgsOf({ ...ok, ...over }, NOW)).toEqual({ ok: false, blocker });
  });
  test('a cell’s prefill lands; a month to come falls back to this one', () => {
    expect(newInvoiceDraft(NOW, { provider: 'vercel', month: '2026-08' })).toMatchObject({
      provider: 'vercel',
      month: '2026-08',
    });
    expect(newInvoiceDraft(NOW, { month: '2027-01' }).month).toBe('2026-10');
  });
  test('Edit prefills an invoice exactly, and sends it back unchanged', () => {
    const inv = ledgerInvoice({
      provider: 'other',
      otherName: 'Domain',
      use: 'running',
      month: '2026-08',
      monthsCovered: 12,
      amountCents: 9_999,
      note: 'A year',
    });
    const draft = draftOfInvoice(inv);
    expect(draft).toMatchObject({ amount: '99.99', otherUse: 'running', monthsCovered: 12 });
    expect(invoiceArgsOf(draft, NOW)).toMatchObject({
      ok: true,
      args: { amountCents: 9_999, otherName: 'Domain', monthsCovered: 12, note: 'A year' },
    });
  });
});

describe('the rate form’s draft', () => {
  test('a price from a day, in micro-dollars; the preview asks the same', () => {
    const d = { ...newRateDraft('fly', 'price', NOW, null), price: '0.0035', day: '2026-10-01' };
    expect(rateArgsOf(d, NOW)).toEqual({
      ok: true,
      args: { meter: 'fly', kind: 'price', effectiveDay: Date.UTC(2026, 9, 1), priceMicros: 3_500 },
    });
    expect(previewArgsOf(d, NOW)).toEqual({
      meter: 'fly',
      effectiveDay: Date.UTC(2026, 9, 1),
      priceMicros: 3_500,
    });
  });
  test('a draft the form would refuse is never previewed; a limit never is', () => {
    const d = newRateDraft('fly', 'price', NOW, null);
    expect(previewArgsOf({ ...d, price: '0.00000001' }, NOW)).toBeNull();
    expect(previewArgsOf({ ...d, price: '1', day: '2028-01-01' }, NOW)).toBeNull();
    expect(previewArgsOf({ ...d, price: '1', note: 'x'.repeat(501) }, NOW)).toBeNull();
    expect(
      previewArgsOf({ ...newRateDraft('ors', 'limit', NOW, null), limit: '5', period: 'day' }, NOW),
    ).toBeNull();
  });
  test('a limit needs its period; a stop needs no number', () => {
    const d = newRateDraft('open-meteo', 'limit', NOW, null);
    expect(rateArgsOf({ ...d, limit: '10,000' }, NOW)).toEqual({ ok: false, blocker: 'period' });
    expect(rateArgsOf({ ...d, limit: '10,000', period: 'day' }, NOW)).toMatchObject({
      ok: true,
      args: { limitBase: 100_000, period: 'day' },
    });
    expect(rateArgsOf({ ...d, stops: true }, NOW)).toMatchObject({
      ok: true,
      args: { stops: true },
    });
    expect(previewArgsOf({ ...newRateDraft('fly', 'price', NOW, null), stops: true }, NOW)).toEqual(
      {
        meter: 'fly',
        effectiveDay: Date.UTC(2026, 9, 14),
        stops: true,
      },
    );
  });
  test('the version in force prefills the form', () => {
    const v = ledgerRate({
      meter: 'r2',
      kind: 'limit',
      limitBase: 10_000_000_000,
      period: 'stored',
    });
    expect(newRateDraft('r2', 'limit', NOW, v)).toMatchObject({ limit: '10', period: 'stored' });
    const p = ledgerRate({ meter: 'fly', kind: 'price', priceMicros: 3_200 });
    expect(newRateDraft('fly', 'price', NOW, p).price).toBe('0.0032');
  });
});

describe('the Rates sheet’s rows', () => {
  test('one row per meter, the version in force and those scheduled', () => {
    const rows = rateRows(
      [
        ledgerRate({ meter: 'fly', kind: 'price', priceMicros: 3_200 }),
        ledgerRate({
          meter: 'fly',
          kind: 'price',
          priceMicros: 3_500,
          effectiveDay: Date.UTC(2026, 10, 1),
        }),
        ledgerRate({
          meter: 'r2',
          kind: 'price',
          priceMicros: 15_000,
          effectiveDay: Date.UTC(2026, 11, 1),
        }),
      ],
      'price',
      NOW,
    );
    expect(rows.map((r) => [r.meter, r.current?.priceMicros ?? null, r.scheduled.length])).toEqual([
      ['fly', 3_200, 1],
      ['r2', null, 1],
    ]);
  });
  test('an answer from before midnight: the version that took effect today is in force, not yesterday’s', () => {
    // The read ran yesterday: it holds yesterday's version and today's as scheduled.
    const old = ledgerRate({ meter: 'fly', kind: 'price', priceMicros: 3_200 });
    const today = ledgerRate({
      meter: 'fly',
      kind: 'price',
      priceMicros: 3_500,
      effectiveDay: Date.UTC(2026, 9, 14),
    });
    const [row] = rateRows([old, today], 'price', NOW);
    expect(row?.current?.priceMicros).toBe(3_500);
    expect(row?.scheduled).toEqual([]);
    // A stop that took effect today leaves nothing in force (as core's `priceInForce` says).
    const stop = ledgerRate({
      meter: 'fly',
      kind: 'price',
      stops: true,
      effectiveDay: Date.UTC(2026, 9, 14),
    });
    expect(rateRows([old, stop], 'price', NOW)[0]?.current).toBeNull();
  });
  test('changed this season counts the season’s set lines only', () => {
    const lines = [
      ledgerHistoryLine({ action: 'set_rate', targetId: 'a', at: Date.UTC(2026, 9, 1) }),
      ledgerHistoryLine({ action: 'withdraw_rate', targetId: 'a', at: Date.UTC(2026, 9, 2) }),
      ledgerHistoryLine({ action: 'set_rate', targetId: 'b', at: Date.UTC(2026, 5, 30) }),
    ];
    expect(changedThisSeason(lines, 2026)).toHaveLength(1);
  });
});

describe('a history line, from its row’s metadata', () => {
  const fields = {
    provider: 'convex',
    otherName: null,
    otherUse: null,
    month: '2026-09',
    monthsCovered: 1,
    amountCents: 2_000,
    number: null,
    note: null,
  };
  test('an add names the bill and its amount', () => {
    const f = historyFacts(
      ledgerHistoryLine({ action: 'add_invoice', targetId: 'i', metadata: { next: fields } }),
    );
    expect(f).toMatchObject({ subject: 'Convex · Sep 2026', figure: '$20.00', before: null });
  });
  test('a change names what moved, the amount before and after', () => {
    const f = historyFacts(
      ledgerHistoryLine({
        action: 'change_invoice',
        targetId: 'i',
        metadata: { prev: fields, next: { ...fields, amountCents: 2_500, note: 'Pro' } },
      }),
    );
    expect(f).toMatchObject({
      changed: ['amountCents', 'note'],
      before: '$20.00',
      figure: '$25.00',
    });
    expect(fieldsWords(f.changed)).toBe('changed the amount and the note');
    expect(fieldsWords([])).toBe('changed it');
  });
  test('a delete or a restore names the bill', () => {
    for (const action of ['delete_invoice', 'restore_invoice'] as const) {
      expect(
        historyFacts(ledgerHistoryLine({ action, targetId: 'i', metadata: { fields } })),
      ).toMatchObject({ subject: 'Convex · Sep 2026', figure: '$20.00' });
    }
  });
  test('a rate names its figure, the one before, its day and what it repriced', () => {
    const f = historyFacts(
      ledgerHistoryLine({
        action: 'set_rate',
        targetId: 'r',
        metadata: {
          meter: 'fly',
          kind: 'price',
          effectiveDay: Date.UTC(2026, 9, 1),
          version: { priceMicros: 3_500, stops: false },
          before: { priceMicros: 3_200, stops: false },
          repriced: { days: 14, beforeCents: 12, afterCents: 13 },
        },
      }),
    );
    expect(f).toMatchObject({
      subject: 'Fly',
      figure: '$0.0035',
      before: '$0.0032',
      tail: { meter: 'fly', kind: 'price', day: Date.UTC(2026, 9, 1) },
      repriced: { days: 14, beforeCents: 12, afterCents: 13 },
    });
    expect(repricedLine(f.repriced)).toBe('Repriced 14 metered days: $0.12 → $0.13');
    expect(repricedLine(null)).toBe('No metered day was repriced');
  });
  test('a note changed in place: whose version, its note before and after, no figure', () => {
    const f = historyFacts(
      ledgerHistoryLine({
        action: 'note_rate',
        targetId: 'rate_fly',
        metadata: {
          meter: 'fly',
          kind: 'price',
          effectiveDay: Date.UTC(2026, 6, 1),
          prev: 'shared-cpu-1x',
          next: null,
        },
      }),
    );
    expect(f).toMatchObject({
      kind: 'note_rate',
      subject: 'Fly',
      figure: null,
      before: null,
      repriced: null,
      tail: { meter: 'fly', kind: 'price', day: Date.UTC(2026, 6, 1), period: null },
      note: { prev: 'shared-cpu-1x', next: null },
    });
  });
  test('a note change is not a rate change this season', () => {
    const at = Date.UTC(2026, 9, 2);
    const lines = [
      ledgerHistoryLine({ action: 'note_rate', targetId: 'a', at }),
      ledgerHistoryLine({ action: 'set_rate', targetId: 'a', at }),
    ];
    expect(changedThisSeason(lines, 2026).map((l) => l.action)).toEqual(['set_rate']);
  });
  test('a row missing its metadata says less, never throws', () => {
    for (const action of [
      'add_invoice',
      'change_invoice',
      'delete_invoice',
      'restore_invoice',
      'set_rate',
      'withdraw_rate',
      'note_rate',
    ] as const) {
      expect(() => historyFacts(ledgerHistoryLine({ action, targetId: 'x' }))).not.toThrow();
    }
    expect(historyFacts(ledgerHistoryLine({ action: 'note_rate', targetId: 'x' }))).toMatchObject({
      subject: null,
      tail: null,
      note: { prev: null, next: null },
    });
    fc.assert(
      fc.property(fc.object(), (metadata) => {
        expect(() =>
          historyFacts(ledgerHistoryLine({ action: 'note_rate', targetId: 'x', metadata })),
        ).not.toThrow();
      }),
    );
    fc.assert(
      fc.property(fc.object(), (metadata) => {
        expect(() =>
          historyFacts(ledgerHistoryLine({ action: 'set_rate', targetId: 'x', metadata })),
        ).not.toThrow();
      }),
    );
  });
});

describe('a new invoice’s month follows the season on screen', () => {
  test('a past season defaults to its last month; this season to this month; a prefill wins', () => {
    expect(newInvoiceDraft(LEDGER_NOW, {}, 2025).month).toBe('2026-06');
    expect(newInvoiceDraft(LEDGER_NOW, {}, 2026).month).toBe('2026-10');
    expect(newInvoiceDraft(LEDGER_NOW).month).toBe('2026-10');
    expect(newInvoiceDraft(LEDGER_NOW, { month: '2025-09' }, 2026).month).toBe('2025-09');
  });
});
