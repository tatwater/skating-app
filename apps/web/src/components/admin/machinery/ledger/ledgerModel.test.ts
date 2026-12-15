import type { Id } from '@skating/convex/dataModel';
import {
  LEDGER_PROVIDER_KEYS,
  type LedgerMeterKey,
  type LedgerMonth,
  type LedgerProviderKey,
  ledgerMonthsOfSeason,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { centsWords } from '../frame/ledgerFrame';
import {
  EMPTY_LEDGER,
  EMPTY_RECORD,
  FILLED_LEDGER,
  FILLED_RECORD,
  LEDGER_NOW,
  type LedgerRecordFixture,
  ledgerInvoice,
  ledgerRate,
  ledgerSeasonOf,
  ledgerTotalsOf,
  meterMonth,
} from './ledgerFixtures';
import {
  columnsOf,
  freeTiersOf,
  invoicesCovering,
  lastChangedOf,
  ledgerPageOf,
  paceOf,
  percentOf,
} from './ledgerModel';
import * as L from './ledgerWords';

const SEASON_MONTHS = ledgerMonthsOfSeason(2026);
/** July to October 2026: the months so far on the fixtures' clock. */
const SO_FAR = SEASON_MONTHS.slice(0, 4) as LedgerMonth[];

const page = (
  record: LedgerRecordFixture,
  access: 'read' | 'write' = 'write',
  over: { cell?: string; now?: number } = {},
) =>
  ledgerPageOf({
    season: ledgerSeasonOf(record, { now: over.now ?? LEDGER_NOW }),
    access,
    now: over.now ?? LEDGER_NOW,
    timeZone: 'UTC',
    ...(over.cell !== undefined && { cell: over.cell }),
  });

/** A dollars string back to cents (for checking sums the model formatted). */
const centsOf = (text: string) => Number(text.replace(/[$,]/g, '').replace('.', ''));

// ── Arbitraries: a ledger built through core's own math (the fixtures' builders) ─────────────────

const PROVIDERS = LEDGER_PROVIDER_KEYS.filter((k) => k !== 'other');
const arbInvoice = fc.record({
  provider: fc.oneof(
    fc.constantFrom<LedgerProviderKey>(...PROVIDERS),
    fc.constant<LedgerProviderKey>('other'),
  ),
  otherName: fc.constantFrom('Domain', 'Fonts', 'Printer'),
  use: fc.constantFrom('running' as const, 'tooling' as const),
  month: fc.constantFrom(...SO_FAR),
  monthsCovered: fc.integer({ min: 1, max: 14 }),
  amountCents: fc.integer({ min: 1, max: 10_000_000 }),
});
const arbMeterMonth = fc.record({
  meter: fc.constantFrom<LedgerMeterKey>('open-meteo', 'ors', 'resend', 'fly', 'r2'),
  month: fc.constantFrom(...SO_FAR),
  days: fc.array(fc.integer({ min: 0, max: 400_000 }), { minLength: 1, maxLength: 14 }),
});
const arbRecord = fc
  .record({
    invoices: fc.array(arbInvoice, { maxLength: 8 }),
    prices: fc.subarray(['open-meteo', 'ors', 'resend', 'fly', 'r2'] as LedgerMeterKey[]),
    priceMicros: fc.integer({ min: 1, max: 50_000 }),
    meters: fc.uniqueArray(arbMeterMonth, {
      maxLength: 8,
      selector: (m) => `${m.meter} ${m.month}`,
    }),
    truncated: fc.boolean(),
  })
  .map(
    ({ invoices, prices, priceMicros, meters, truncated }): LedgerRecordFixture => ({
      invoices: invoices.map((i, n) =>
        ledgerInvoice({
          id: `inv${n}` as Id<'ledgerInvoices'>,
          provider: i.provider,
          month: i.month,
          monthsCovered: i.monthsCovered,
          amountCents: i.amountCents,
          ...(i.provider === 'other' && { otherName: i.otherName, use: i.use }),
        }),
      ),
      rates: prices.map((meter) => ledgerRate({ meter, kind: 'price', priceMicros })),
      meterMonths: meters.map((m) =>
        meterMonth(
          m.meter,
          m.month,
          m.days.map((quantity, i) => ({ day: i + 1, quantity })),
        ),
      ),
      computedAt: null,
      invoicesTruncated: truncated,
    }),
  );

// ── Dollars ─────────────────────────────────────────────────────────────────────────────────────

describe('dollars from integer cents', () => {
  test('two cents digits always, grouped dollars, and back again exactly', () => {
    expect(centsWords(0)).toBe('$0.00');
    expect(centsWords(10)).toBe('$0.10');
    expect(centsWords(7_580)).toBe('$75.80');
    expect(centsWords(123_456_789)).toBe('$1,234,567.89');
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000_000_000 }), (cents) => {
        const text = centsWords(cents);
        expect(text).toMatch(/^\$\d{1,3}(,\d{3})*\.\d{2}$/);
        expect(centsOf(text)).toBe(cents);
      }),
    );
  });

  test('a share and a pace are integer divisions, half to even', () => {
    expect(percentOf(5_000, 7_580)).toBe(66);
    expect(percentOf(1, 0)).toBeNull();
    // 200 cents through day 14 of October's 31: 442.857… → 443.
    expect(paceOf(200, '2026-10', 14)).toBe(443);
    expect(paceOf(200, '2026-10', null)).toBeNull();
    expect(paceOf(200, '2026-10', 0)).toBeNull();
    fc.assert(
      fc.property(fc.nat(1_000_000), fc.integer({ min: 1, max: 31 }), (cents, day) => {
        const pace = paceOf(cents, '2026-10', day);
        expect(Number.isInteger(pace)).toBe(true);
        expect(pace).toBeGreaterThanOrEqual(cents);
      }),
    );
  });
});

// ── The table ───────────────────────────────────────────────────────────────────────────────────

describe('Dollars · by month', () => {
  test('columns are exactly the providers with anything counted — running first, then tooling, each in the picker’s order', () => {
    fc.assert(
      fc.property(arbRecord, (record) => {
        const season = ledgerSeasonOf(record);
        const view = page(record);
        const counted = new Set(
          season.cells.filter((c) => c.counted !== null).map((c) => c.column),
        );
        expect(new Set(view.columns.map((c) => c.column))).toEqual(counted);
        expect(view.columns).toHaveLength(counted.size);
        // Order: every running column before every tooling one; inside a use, the picker's order.
        const uses = view.columns.map((c) => c.use);
        expect(uses).toEqual([...uses].sort((a, b) => (a === b ? 0 : a === 'running' ? -1 : 1)));
        const pick = (col: string) => {
          const cell = season.cells.find((c) => c.column === col);
          return LEDGER_PROVIDER_KEYS.indexOf(cell?.provider ?? 'other');
        };
        for (const use of ['running', 'tooling'] as const) {
          const order = view.columns.filter((c) => c.use === use).map((c) => pick(c.column));
          expect(order).toEqual([...order].sort((a, b) => a - b));
        }
        expect(view.bothUses).toBe(uses.includes('running') && uses.includes('tooling'));
      }),
    );
  });

  test('every cell, month total and the season row equal the cells’ counted cents — an invoice replaces its estimate, never adds to it, and the estimate shows beside it', () => {
    fc.assert(
      fc.property(arbRecord, (record) => {
        const season = ledgerSeasonOf(record);
        const view = page(record);
        let seasonSum = 0;
        for (const row of view.rows) {
          let rowSum = 0;
          for (const cell of row.cells) {
            const src = season.cells.find((c) => c.month === row.month && c.column === cell.column);
            if (src === undefined || src.counted === null) {
              expect(cell.text).toBe(row.toCome ? '' : L.DASH);
              expect(cell.besideText).toBeNull();
              continue;
            }
            const replaced = src.counted === 'invoice' ? src.invoicedCents : src.estimateCents;
            expect(cell.text).toBe(centsWords(replaced ?? -1));
            expect(cell.besideText).toBe(
              src.counted === 'invoice' && src.estimateCents !== null
                ? centsWords(src.estimateCents)
                : null,
            );
            rowSum += src.countedCents;
          }
          const any = row.cells.some((c) => c.counted !== null);
          expect(row.totalText).toBe(any ? centsWords(rowSum) : row.toCome ? '' : L.DASH);
          seasonSum += rowSum;
        }
        const columnSum = view.seasonRow.cells.reduce((n, t) => n + centsOf(t), 0);
        if (view.empty) {
          expect(view.seasonRow.totalText).toBe(L.DASH);
        } else {
          expect(view.seasonRow.totalText).toBe(centsWords(seasonSum));
          expect(columnSum).toBe(seasonSum);
          expect(view.stats.season.value).toBe(centsWords(seasonSum));
        }
      }),
    );
  });

  test('a cell is a button only for a ledger editor: one invoice opens it, several list them, none adds one — never in a month to come', () => {
    fc.assert(
      fc.property(arbRecord, (record) => {
        const season = ledgerSeasonOf(record);
        for (const row of page(record, 'read').rows) {
          for (const cell of row.cells) expect(cell.action).toBeNull();
        }
        for (const row of page(record, 'write').rows) {
          for (const cell of row.cells) {
            const covering = invoicesCovering(season.invoices, row.month, cell.column);
            expect(cell.invoices).toBe(covering.length);
            if (covering.length > 1) {
              expect(cell.action).toEqual({ kind: 'list', month: row.month, column: cell.column });
            } else if (covering.length === 1) {
              expect(cell.action).toEqual({ kind: 'open', invoiceId: covering[0]?.id });
            } else if (row.toCome) {
              expect(cell.action).toBeNull();
            } else {
              expect(cell.action).toMatchObject({ kind: 'add', month: row.month });
            }
            expect(cell.actionLabel === null).toBe(cell.action === null);
          }
        }
      }),
    );
  });

  test('the filled season: Fly’s September invoice counts with its estimate beside; two Convex bills list; Apple’s year spreads into months to come', () => {
    const view = page(FILLED_RECORD);
    expect(view.columns.map((c) => c.label)).toEqual([
      'Convex',
      'Vercel',
      'Cloudflare',
      'Fly',
      'Anthropic',
      'Apple Developer',
    ]);
    expect(view.columns.map((c) => c.sub)).toEqual([
      'invoiced',
      'invoiced',
      'estimated',
      'invoiced + est.',
      'invoiced',
      'invoiced',
    ]);
    const sep = view.rows.find((r) => r.month === '2026-09');
    const fly = sep?.cells.find((c) => c.column === 'fly');
    expect(fly).toMatchObject({ text: '$0.40', counted: 'invoice' });
    expect(fly?.besideText).not.toBeNull();
    expect(sep?.cells.find((c) => c.column === 'convex')).toMatchObject({
      text: '$28.10',
      action: { kind: 'list', month: '2026-09', column: 'convex' },
    });
    const may = view.rows.find((r) => r.month === '2027-05');
    expect(may?.toCome).toBe(true);
    expect(may?.cells.find((c) => c.column === 'apple')).toMatchObject({
      counted: 'invoice',
      action: { kind: 'open' },
    });
    expect(may?.cells.find((c) => c.column === 'convex')).toMatchObject({ text: '', action: null });
    expect(view.rows.find((r) => r.month === '2026-10')).toMatchObject({
      soFar: true,
      toCome: false,
    });
    expect(view.updatedText).toBe('Last changed 12:10');
  });

  test('an Other bill takes its own name as its column, under its use', () => {
    const record: LedgerRecordFixture = {
      ...EMPTY_RECORD,
      invoices: [
        ledgerInvoice({ provider: 'other', otherName: 'Domain', use: 'running', month: '2026-08' }),
        ledgerInvoice({ provider: 'zed', month: '2026-08' }),
      ],
    };
    const view = page(record);
    expect(view.columns.map((c) => [c.label, c.use, c.firstOfUse])).toEqual([
      ['Domain', 'running', true],
      ['Zed', 'tooling', true],
    ]);
  });

  test('columnsOf leaves out a column that counts nothing', () => {
    const cols = columnsOf(
      [
        { ...FILLED_LEDGER.season.cells[0], column: 'vercel', provider: 'vercel', counted: null },
      ] as never,
      () => 'x',
    );
    expect(cols).toEqual([]);
  });
});

// ── The stats and the empty ledger ──────────────────────────────────────────────────────────────

describe('the stats', () => {
  test('the filled season: the season and its split, October so far with its pace, the largest provider', () => {
    const view = page(FILLED_RECORD);
    const t = FILLED_LEDGER.season.totals;
    expect(view.stats.season).toMatchObject({
      label: 'This season',
      value: centsWords(t.countedCents),
      sub: `${centsWords(t.invoicedCents)} invoiced · ${centsWords(t.estimatedCents)} estimated`,
      tone: 'default',
    });
    expect(view.stats.month.label).toBe('October so far');
    expect(view.stats.month.sub).toMatch(/^On pace for \$\d+\.\d\d estimated$/);
    const top = t.byColumn[0];
    expect(view.stats.largest.value).toBe(centsWords(top?.cents ?? 0));
    expect(view.stats.largest.sub).toMatch(/^\S.* · \d+% of the season$/);
  });

  test('the empty ledger says nothing’s entered yet, and draws no zero anywhere', () => {
    const view = page(EMPTY_RECORD);
    expect(view.empty).toBe(true);
    expect(view.columns).toEqual([]);
    expect(view.freeTiers).toEqual([]);
    expect(view.invoices).toEqual([]);
    expect(view.updatedText).toBeNull();
    expect(view.stats.season).toMatchObject({ value: L.DASH, sub: L.NOTHING_YET, tone: 'dim' });
    expect(view.stats.month).toMatchObject({ value: L.DASH, tone: 'dim' });
    expect(view.stats.largest).toMatchObject({ value: L.DASH, tone: 'dim' });
    expect(JSON.stringify(view)).not.toMatch(/\$0\.00|\b0%/);
    // Months so far read the dash; the months to come are blank.
    expect(view.rows.map((r) => r.totalText)).toEqual([
      ...SO_FAR.map(() => L.DASH),
      ...SEASON_MONTHS.slice(4).map(() => ''),
    ]);
    expect(view.seasonRow.totalText).toBe(L.DASH);
    expect(view.spend.every((b) => b.invoicedCents === 0 && b.estimatedCents === 0)).toBe(true);
  });

  test('a month with nothing counted yet says so (no zero), and a past season’s last month reads plainly', () => {
    const record: LedgerRecordFixture = {
      ...EMPTY_RECORD,
      invoices: [ledgerInvoice({ provider: 'vercel', month: '2026-08' })],
    };
    expect(page(record).stats.month).toMatchObject({ value: L.DASH, sub: L.NOTHING_THIS_MONTH });
    const later = Date.UTC(2027, 7, 3);
    const past = ledgerPageOf({
      season: ledgerSeasonOf(record, { now: later }),
      access: 'read',
      now: later,
    });
    expect(past.current).toBe(false);
    expect(past.stats.month.label).toBe('June');
  });

  test('a month with only invoices says its invoices, no pace', () => {
    const record: LedgerRecordFixture = {
      ...EMPTY_RECORD,
      invoices: [ledgerInvoice({ provider: 'vercel', month: '2026-10', amountCents: 2_000 })],
    };
    expect(page(record).stats.month).toMatchObject({ value: '$20.00', sub: '$20.00 invoiced' });
  });

  test('a truncated season says its figures may be short', () => {
    const view = page({ ...FILLED_RECORD, invoicesTruncated: true });
    expect(view.truncated).toBe(true);
    expect(view.stats.season.sub).toMatch(/· May be short$/);
    expect(page(FILLED_RECORD).truncated).toBe(false);
    expect(page(FILLED_RECORD).stats.season.sub).not.toMatch(/short/);
  });

  test('Last changed is a time today, or a day and a time before today', () => {
    expect(lastChangedOf(null, LEDGER_NOW)).toBeNull();
    expect(lastChangedOf(Date.UTC(2026, 9, 14, 2, 10), LEDGER_NOW, 'UTC')).toBe(
      'Last changed 02:10',
    );
    expect(lastChangedOf(Date.UTC(2026, 9, 12, 2, 10), LEDGER_NOW, 'UTC')).toBe(
      'Last changed Oct 12, 02:10',
    );
  });
});

// ── Free tiers: the limits rule ─────────────────────────────────────────────────────────────────

describe('Free tiers', () => {
  const tiers = (record: LedgerRecordFixture, now = LEDGER_NOW) =>
    freeTiersOf(ledgerSeasonOf(record, { now }), now);
  const omDay = (limitBase: number, period: 'minute' | 'hour' | 'day' | 'month') => ({
    ...EMPTY_RECORD,
    rates: [ledgerRate({ meter: 'open-meteo', kind: 'limit', limitBase, period })],
    meterMonths: [
      meterMonth('open-meteo', '2026-09', [{ day: 3, quantity: 50_000 }]),
      meterMonth('open-meteo', '2026-10', [
        { day: 13, quantity: 70_000 },
        { day: 14, quantity: 74_000 },
      ]),
    ],
  });

  test('the filled season: one row per meter with a typed limit, in the meters’ order', () => {
    const rows = page(FILLED_RECORD).freeTiers;
    expect(rows.map((r) => r.meter)).toEqual(['open-meteo', 'ors', 'resend', 'r2']);
    expect(rows.map((r) => r.provider)).toEqual([
      'Open-Meteo',
      'OpenRouteService',
      'Resend',
      'Cloudflare',
    ]);
  });

  test('Resend’s own count is said beside its row, in the viewer’s zone; the others say none', () => {
    const rows = freeTiersOf(
      ledgerSeasonOf(FILLED_RECORD, { now: LEDGER_NOW }),
      LEDGER_NOW,
      undefined,
      'America/Chicago',
    );
    expect(rows.find((r) => r.meter === 'resend')?.providerNote).toBe(
      'Resend’s own count: 41 this billing period, sent and received, as of 14 Oct, 15:05',
    );
    expect(rows.filter((r) => r.meter !== 'resend').map((r) => r.providerNote)).toEqual([
      null,
      null,
      null,
    ]);
  });

  test('a day’s limit is held against today’s count', () => {
    const [row] = tiers(omDay(100_000, 'day'));
    expect(row?.limit).toMatchObject({ value: 7_400, max: 10_000, period: 'day' });
    expect(row?.limit.text).toBe('7,400 of 10,000 a day');
    expect(row?.monthText).toBe('14,400');
    expect(row?.seasonText).toBe('19,400');
  });

  test('before today is rolled up, a day’s limit is said in words, never against yesterday', () => {
    const [row] = tiers(omDay(100_000, 'day'), Date.UTC(2026, 9, 15, 3));
    expect(row?.limit.value).toBeNull();
    expect(row?.limit.text).toBe('Limit 10,000 a day');
  });

  test('a month’s limit is held against the month so far', () => {
    const [row] = tiers(omDay(1_000_000, 'month'));
    expect(row?.limit).toMatchObject({ value: 14_400, max: 100_000 });
    expect(row?.limit.text).toBe('14,400 of 100,000 a month');
  });

  test('a minute’s or an hour’s limit is in words only', () => {
    for (const period of ['minute', 'hour'] as const) {
      const [row] = tiers(omDay(6_000, period));
      expect(row?.limit.value).toBeNull();
      expect(row?.limit.text).toBe(`Limit 600 ${period === 'minute' ? 'a minute' : 'an hour'}`);
    }
  });

  test('a stored limit is held against the newest level, and the season is that level', () => {
    const record: LedgerRecordFixture = {
      ...EMPTY_RECORD,
      rates: [
        ledgerRate({ meter: 'r2', kind: 'limit', limitBase: 10_000_000_000, period: 'stored' }),
      ],
      meterMonths: [
        meterMonth('r2', '2026-09', [{ day: 30, quantity: 2_000_000_000 }]),
        meterMonth('r2', '2026-10', [
          { day: 1, quantity: 2_100_000_000 },
          { day: 14, quantity: 2_400_000_000 },
        ]),
      ],
    };
    const [row] = tiers(record);
    expect(row?.limit).toMatchObject({ value: 2.4, max: 10 });
    expect(row?.limit.text).toBe('2.4 of 10 GB stored');
    expect(row?.seasonText).toBe('2.4');
    expect(row?.seasonIsLevel).toBe(true);
  });

  test('no typed limit, no row; a meter with no reading, no row', () => {
    const noLimit: LedgerRecordFixture = {
      ...EMPTY_RECORD,
      meterMonths: [meterMonth('ors', '2026-10', [{ day: 14, quantity: 9 }])],
    };
    expect(tiers(noLimit)).toEqual([]);
    const noReading: LedgerRecordFixture = {
      ...EMPTY_RECORD,
      rates: [ledgerRate({ meter: 'r2', kind: 'limit', limitBase: 10, period: 'stored' })],
    };
    expect(tiers(noReading)).toEqual([]);
  });

  test('this month is held against today’s typed limit: one typed today shows, one stopped today is gone', () => {
    const TODAY = Date.UTC(2026, 9, 14);
    // Quiet since the 9th: the season read's limit is the one in force on that last metered day.
    const typedToday: LedgerRecordFixture = {
      ...EMPTY_RECORD,
      rates: [
        ledgerRate({
          meter: 'ors',
          kind: 'limit',
          limitBase: 2_000,
          period: 'month',
          effectiveDay: TODAY,
        }),
      ],
      meterMonths: [meterMonth('ors', '2026-10', [{ day: 9, quantity: 31 }])],
    };
    const season = ledgerSeasonOf(typedToday, { now: LEDGER_NOW });
    // Before the frame's totals are held, the season read's answer stands (no limit on the 9th).
    expect(freeTiersOf(season, LEDGER_NOW)).toEqual([]);
    const [row] = freeTiersOf(season, LEDGER_NOW, ledgerTotalsOf(typedToday).limits);
    expect(row?.limit).toMatchObject({ value: 31, max: 2_000, period: 'month' });
    expect(row?.limit.text).toBe('31 of 2,000 a month');

    // A limit stopped today: the season read still holds it on the 9th; today's limits don't.
    const stoppedToday: LedgerRecordFixture = {
      ...typedToday,
      rates: [
        ledgerRate({ meter: 'ors', kind: 'limit', limitBase: 2_000, period: 'month' }),
        ledgerRate({ meter: 'ors', kind: 'limit', stops: true, effectiveDay: TODAY }),
      ],
    };
    const held = ledgerSeasonOf(stoppedToday, { now: LEDGER_NOW });
    expect(freeTiersOf(held, LEDGER_NOW).map((r) => r.meter)).toEqual(['ors']);
    expect(freeTiersOf(held, LEDGER_NOW, ledgerTotalsOf(stoppedToday).limits)).toEqual([]);
  });

  test('an earlier season keeps the limit of its own last metered day, whatever today’s', () => {
    const past: LedgerRecordFixture = {
      ...EMPTY_RECORD,
      rates: [ledgerRate({ meter: 'ors', kind: 'limit', limitBase: 2_000, period: 'month' })],
      meterMonths: [meterMonth('ors', '2026-10', [{ day: 9, quantity: 31 }])],
    };
    const later = Date.UTC(2027, 7, 3, 12);
    const season = ledgerSeasonOf(past, { now: later, season: 2026 });
    expect(freeTiersOf(season, later, []).map((r) => r.meter)).toEqual(['ors']);
  });

  test('a level meter is held only by its newest reading: a day’s limit on R2 is said in words', () => {
    const record: LedgerRecordFixture = {
      ...EMPTY_RECORD,
      rates: [ledgerRate({ meter: 'r2', kind: 'limit', limitBase: 10_000_000_000, period: 'day' })],
      meterMonths: [meterMonth('r2', '2026-10', [{ day: 14, quantity: 2_400_000_000 }])],
    };
    const [row] = tiers(record);
    expect(row?.limit.value).toBeNull();
    expect(row?.limit.text).toBe('Limit 10 a day');
  });
});

// ── The Invoices pane ───────────────────────────────────────────────────────────────────────────

describe('the Invoices pane', () => {
  test('every live invoice, newest month first, each naming who entered it; no link, no file', () => {
    const view = page(FILLED_RECORD);
    expect(view.invoiceCount).toBe(FILLED_RECORD.invoices.length);
    // Newest month first, then newest entered (the server's order, kept).
    expect(view.invoices.map((c) => c.label)).toEqual(
      FILLED_LEDGER.season.invoices.map((i) => i.label),
    );
    expect(view.invoices.map((c) => c.monthText.slice(0, 3))).toEqual([
      'Sep',
      'Sep',
      'Sep',
      'Sep',
      'Sep',
      'Aug',
      'Jul',
    ]);
    expect(view.invoices.at(-1)).toMatchObject({
      monthText: 'Jul 2026 – Jun 2027',
      amountText: '$99.00',
      sub: 'Developer Program, a year · Spread over 12 months · Added by Teagan',
    });
    expect(JSON.stringify(view.invoices)).not.toMatch(/bill|https?:|pdf/i);
    expect(view.narrowed).toBeNull();
  });

  test('cell= narrows the list to the invoices covering that provider-month', () => {
    const view = page(FILLED_RECORD, 'write', { cell: '2026-09.convex' });
    expect(view.invoices.map((c) => c.amountText)).toEqual(['$25.00', '$3.10']);
    expect(view.narrowed).toEqual({ label: 'Convex', monthText: 'Sep 2026' });
    expect(view.invoiceCount).toBe(FILLED_RECORD.invoices.length);
    // A cell nothing covers lists nothing, and still names itself.
    const none = page(FILLED_RECORD, 'write', { cell: '2026-07.vercel' });
    expect(none.invoices).toEqual([]);
    expect(none.narrowed).toEqual({ label: 'Vercel', monthText: 'Jul 2026' });
    // A cell the URL garbled is no narrowing at all.
    expect(page(FILLED_RECORD, 'write', { cell: 'nope' }).narrowed).toBeNull();
  });
});

describe('the empty fixture, as the page first opens', () => {
  test('is the default empty ledger', () => {
    expect(
      ledgerPageOf({ season: EMPTY_LEDGER.season, access: 'read', now: LEDGER_NOW }).empty,
    ).toBe(true);
  });
});

describe('the head’s zone note', () => {
  test('names the viewer’s zone for its times and says billing days are UTC', () => {
    expect(L.zoneNote('EST')).toBe('Times in EST · billing days in UTC');
  });
});
