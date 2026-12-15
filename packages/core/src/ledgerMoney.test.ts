import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  addLedgerMonths,
  daysInLedgerMonth,
  LEDGER_GROUPS,
  LEDGER_MAX_MONTHS_COVERED,
  LEDGER_MAX_PRICE_MICROS,
  LEDGER_METER_KEYS,
  LEDGER_METERS,
  LEDGER_PROVIDER_KEYS,
  LEDGER_USES,
  type LedgerMeterKey,
  type LedgerMonth,
  type LedgerProviderKey,
  ledgerMonthStartMs,
} from './ledger';
import {
  divideHalfEven,
  estimateDenominator,
  estimateMonth,
  type LedgerCell,
  type LedgerDayQuantity,
  type LedgerEstimate,
  type LedgerInvoiceInput,
  type LedgerLimitVersion,
  type LedgerMeterMonth,
  type LedgerMeterRow,
  type LedgerPriceVersion,
  ledgerTotals,
  limitInForce,
  priceInForce,
  reconcileLedger,
  repricePreview,
  rollupMeterMonth,
  spreadInvoice,
} from './ledgerMoney';

const DAY = 86_400_000;
const dayOf = (month: LedgerMonth, day: number) => ledgerMonthStartMs(month) + (day - 1) * DAY;

// ─── Builders ───────────────────────────────────────────────────────────────────────────────────

let nextId = 0;
function price(
  effectiveDay: number,
  priceMicros: number | null,
  extra: Partial<LedgerPriceVersion> = {},
): LedgerPriceVersion {
  nextId++;
  return {
    id: `p${String(nextId).padStart(6, '0')}`,
    effectiveDay,
    setAt: nextId,
    priceMicros,
    stops: false,
    ...extra,
  };
}

function limit(
  effectiveDay: number,
  limitBase: number | null,
  extra: Partial<LedgerLimitVersion> = {},
): LedgerLimitVersion {
  nextId++;
  return {
    id: `l${nextId}`,
    effectiveDay,
    setAt: nextId,
    limitBase,
    period: 'day',
    stops: false,
    ...extra,
  };
}

function meterMonth(
  meter: LedgerMeterKey,
  month: LedgerMonth,
  days: LedgerDayQuantity[],
): LedgerMeterMonth {
  return { meter, month, days, total: 0, peak: 0, peakDay: null };
}

/** Every day of the month at `quantity`. */
function fullMonth(meter: LedgerMeterKey, month: LedgerMonth, quantity: number): LedgerMeterMonth {
  return meterMonth(
    meter,
    month,
    Array.from({ length: daysInLedgerMonth(month) }, (_, i) => ({ day: i + 1, quantity })),
  );
}

function invoice(
  provider: LedgerProviderKey,
  month: LedgerMonth,
  amountCents: number,
  extra: Partial<LedgerInvoiceInput> = {},
): LedgerInvoiceInput {
  nextId++;
  return {
    id: `i${String(nextId).padStart(6, '0')}`,
    provider,
    otherName: null,
    otherUse: null,
    month,
    monthsCovered: 1,
    amountCents,
    ...extra,
  };
}

function estimate(meter: LedgerMeterKey, month: LedgerMonth, cents: number): LedgerEstimate {
  return { meter, month, cents, pricedDays: 1, unpricedDays: 0, pricedQuantity: 1 };
}

// ─── An independent model (sort, then scan; BigInt; the real helper rounds) ─────────────────────

function modelPrice(versions: readonly LedgerPriceVersion[], dayMs: number): number | null {
  const sorted = [...versions].sort(
    (a, b) =>
      b.effectiveDay - a.effectiveDay ||
      b.setAt - a.setAt ||
      (b.id > a.id ? 1 : b.id < a.id ? -1 : 0),
  );
  const v = sorted.find((x) => x.effectiveDay <= dayMs);
  if (!v || v.stops || v.priceMicros === null) return null;
  return v.priceMicros;
}

function modelNumerator(month: LedgerMeterMonth, versions: readonly LedgerPriceVersion[]): bigint {
  let n = BigInt(0);
  for (const d of month.days) {
    const p = modelPrice(versions, dayOf(month.month, d.day));
    if (p !== null) n += BigInt(d.quantity) * BigInt(p);
  }
  return n;
}

/** The model's cents, through the real (number) `divideHalfEven`: inputs are kept safe for it. */
function modelCents(
  month: LedgerMeterMonth,
  versions: readonly LedgerPriceVersion[],
): number | null {
  const priced = month.days.some(
    (d) => d.quantity > 0 && modelPrice(versions, dayOf(month.month, d.day)) !== null,
  );
  if (!priced) return null;
  return divideHalfEven(
    Number(modelNumerator(month, versions)),
    estimateDenominator(month.meter, month.month),
  );
}

// ─── Arbitraries ────────────────────────────────────────────────────────────────────────────────

const monthArb = fc
  .record({ y: fc.integer({ min: 2024, max: 2032 }), m: fc.integer({ min: 1, max: 12 }) })
  .map(({ y, m }) => `${y}-${String(m).padStart(2, '0')}`);
const meterArb = fc.constantFrom(...LEDGER_METER_KEYS);

/** Days of the month (distinct) with quantities kept small enough that the model stays safe. */
function daysArb(month: LedgerMonth, maxQuantity = 1_000_000) {
  return fc
    .uniqueArray(
      fc.record({
        day: fc.integer({ min: 1, max: daysInLedgerMonth(month) }),
        quantity: fc.integer({ min: 0, max: maxQuantity }),
      }),
      { selector: (d) => d.day, maxLength: 31 },
    )
    .map((ds) => [...ds].sort((a, b) => a.day - b.day));
}

const meterMonthArb = fc
  .record({ meter: meterArb, month: monthArb })
  .chain(({ meter, month }) => daysArb(month).map((days) => meterMonth(meter, month, days)));

/** Versions around `month`: effective days from 40 days before to 70 after its start. */
function versionsArb(month: LedgerMonth, maxLength = 6) {
  const start = ledgerMonthStartMs(month);
  return fc
    .uniqueArray(
      fc.record({
        id: fc.string({ minLength: 1, maxLength: 4 }),
        offset: fc.integer({ min: -40, max: 70 }),
        setAt: fc.integer({ min: 0, max: 5 }),
        priceMicros: fc.option(fc.integer({ min: 0, max: 1_000_000 }), { freq: 6 }),
        stops: fc.boolean(),
      }),
      { selector: (v) => v.id, maxLength },
    )
    .map((vs) =>
      vs.map(
        (v): LedgerPriceVersion => ({
          id: v.id,
          effectiveDay: start + v.offset * DAY,
          setAt: v.setAt,
          priceMicros: v.priceMicros,
          stops: v.stops && Math.abs(v.offset) % 3 === 0,
        }),
      ),
    );
}

const pricedMonthArb = meterMonthArb.chain((mm) =>
  versionsArb(mm.month).map((versions) => ({ mm, versions })),
);

const invoiceArb = fc
  .record({
    id: fc.uuid(),
    provider: fc.constantFrom(...LEDGER_PROVIDER_KEYS),
    otherName: fc.constantFrom('Linear', 'linear ', 'Notion'),
    otherUse: fc.constantFrom('running' as const, 'tooling' as const),
    month: monthArb,
    monthsCovered: fc.integer({ min: 1, max: LEDGER_MAX_MONTHS_COVERED }),
    amountCents: fc.integer({ min: 1, max: 10_000_000 }),
  })
  .map(
    (i): LedgerInvoiceInput => ({
      ...i,
      otherName: i.provider === 'other' ? i.otherName : null,
      otherUse: i.provider === 'other' ? i.otherUse : null,
    }),
  );

/** A window of months and invoices and estimates landing in and around it. */
const ledgerArb = fc
  .record({
    first: fc.constantFrom('2026-07', '2027-01'),
    span: fc.integer({ min: 1, max: 12 }),
  })
  .chain(({ first, span }) => {
    const nearMonth = fc.integer({ min: -14, max: span + 2 }).map((n) => addLedgerMonths(first, n));
    return fc.record({
      months: fc.constant(Array.from({ length: span }, (_, i) => addLedgerMonths(first, i))),
      invoices: fc.uniqueArray(
        fc.tuple(invoiceArb, nearMonth).map(([inv, month]) => ({ ...inv, month })),
        { selector: (i) => i.id, maxLength: 10 },
      ),
      estimates: fc.uniqueArray(
        fc.record({
          meter: meterArb,
          month: nearMonth,
          cents: fc.integer({ min: 0, max: 5_000_000 }),
        }),
        { selector: (e) => `${e.meter} ${e.month}`, maxLength: 12 },
      ),
    });
  })
  .map(({ months, invoices, estimates }) => ({
    months,
    invoices,
    estimates: estimates.map((e) => estimate(e.meter, e.month, e.cents)),
  }));

function shuffled<T>(xs: readonly T[], seed: number): T[] {
  const out = [...xs];
  let s = seed >>> 0 || 1;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1_103_515_245 + 12_345) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

// ─── Spreading ──────────────────────────────────────────────────────────────────────────────────

describe('spreadInvoice', () => {
  test('a $99 annual bill is $8.25 a month for twelve months', () => {
    const parts = spreadInvoice(invoice('apple', '2026-09', 9_900, { monthsCovered: 12 }));
    expect(parts.map((p) => p.month)).toEqual([
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
      '2027-03',
      '2027-04',
      '2027-05',
      '2027-06',
      '2027-07',
      '2027-08',
    ]);
    expect(parts.every((p) => p.cents === 825 && p.column === 'apple')).toBe(true);
  });

  test('the leftover cents go one apiece to the earliest months', () => {
    expect(
      spreadInvoice(invoice('zed', '2026-07', 10_000, { monthsCovered: 3 })).map((p) => p.cents),
    ).toEqual([3_334, 3_333, 3_333]);
    expect(
      spreadInvoice(invoice('zed', '2026-07', 100, { monthsCovered: 12 })).map((p) => p.cents),
    ).toEqual([9, 9, 9, 9, 8, 8, 8, 8, 8, 8, 8, 8]);
    expect(
      spreadInvoice(invoice('zed', '2026-07', 1, { monthsCovered: 3 })).map((p) => p.cents),
    ).toEqual([1, 0, 0]);
  });

  test('one month is the invoice itself; an Other bill keeps its own column', () => {
    const inv = invoice('other', '2026-11', 4_321, { otherName: ' Linear ', otherUse: 'tooling' });
    expect(spreadInvoice(inv)).toEqual([
      { invoiceId: inv.id, column: 'other:tooling:linear', month: '2026-11', cents: 4_321 },
    ]);
  });

  test('refuses a credit, a fraction of a cent, and a span outside 1–36 months', () => {
    expect(() => spreadInvoice(invoice('zed', '2026-07', -100))).toThrow(/amountCents/);
    expect(() => spreadInvoice(invoice('zed', '2026-07', 10.5))).toThrow(/amountCents/);
    expect(() => spreadInvoice(invoice('zed', '2026-07', 100, { monthsCovered: 0 }))).toThrow(
      /monthsCovered/,
    );
    expect(() => spreadInvoice(invoice('zed', '2026-07', 100, { monthsCovered: 37 }))).toThrow(
      /monthsCovered/,
    );
    expect(() => spreadInvoice(invoice('zed', '2026-07', 100, { monthsCovered: 1.5 }))).toThrow(
      /monthsCovered/,
    );
  });

  test('property: parts conserve every cent, differ by at most one, earliest first, consecutive', () => {
    fc.assert(
      fc.property(invoiceArb, (inv) => {
        const parts = spreadInvoice(inv);
        expect(parts).toHaveLength(inv.monthsCovered);
        expect(sum(parts.map((p) => p.cents))).toBe(inv.amountCents);
        const cents = parts.map((p) => p.cents);
        expect(Math.max(...cents) - Math.min(...cents)).toBeLessThanOrEqual(1);
        for (let i = 1; i < parts.length; i++) {
          expect(cents[i]).toBeLessThanOrEqual(cents[i - 1] as number);
          expect(parts[i]?.month).toBe(addLedgerMonths(inv.month, i));
        }
        expect(parts[0]?.month).toBe(inv.month);
        expect(parts.every((p) => Number.isSafeInteger(p.cents) && p.cents >= 0)).toBe(true);
        if (inv.monthsCovered === 1) expect(cents).toEqual([inv.amountCents]);
      }),
    );
  });
});

// ─── Versions in force ──────────────────────────────────────────────────────────────────────────

describe('priceInForce and limitInForce', () => {
  const m = '2026-11';
  test('the newest version at or before the day wins; none before the first', () => {
    const a = price(dayOf(m, 1), 1_000);
    const b = price(dayOf(m, 15), 2_000);
    expect(priceInForce([a, b], dayOf(m, 1) - DAY)).toBeNull();
    expect(priceInForce([a, b], dayOf(m, 1))).toBe(a);
    expect(priceInForce([a, b], dayOf(m, 14))).toBe(a);
    expect(priceInForce([b, a], dayOf(m, 15))).toBe(b);
    expect(priceInForce([a, b], dayOf(m, 30))).toBe(b);
    expect(priceInForce([], dayOf(m, 30))).toBeNull();
  });

  test('a tie on the day goes to the later setAt, then the larger id, in any order', () => {
    const early = price(dayOf(m, 5), 1, { setAt: 10, id: 'z' });
    const late = price(dayOf(m, 5), 2, { setAt: 20, id: 'a' });
    expect(priceInForce([early, late], dayOf(m, 5))).toBe(late);
    expect(priceInForce([late, early], dayOf(m, 5))).toBe(late);
    const x = price(dayOf(m, 5), 3, { setAt: 30, id: 'x' });
    const y = price(dayOf(m, 5), 4, { setAt: 30, id: 'y' });
    expect(priceInForce([x, y], dayOf(m, 5))).toBe(y);
    expect(priceInForce([y, x], dayOf(m, 5))).toBe(y);
  });

  test('a version that stops prices nothing from its day; a later one resumes', () => {
    const a = price(dayOf(m, 1), 1_000);
    const stop = price(dayOf(m, 10), null, { stops: true });
    const again = price(dayOf(m, 20), 500);
    const vs = [a, stop, again];
    expect(priceInForce(vs, dayOf(m, 9))).toBe(a);
    expect(priceInForce(vs, dayOf(m, 10))).toBeNull();
    expect(priceInForce(vs, dayOf(m, 19))).toBeNull();
    expect(priceInForce(vs, dayOf(m, 20))).toBe(again);
    // stops wins even when a price was typed beside it, and a null price prices nothing
    expect(priceInForce([price(dayOf(m, 1), 9, { stops: true })], dayOf(m, 2))).toBeNull();
    expect(priceInForce([price(dayOf(m, 1), null)], dayOf(m, 2))).toBeNull();
  });

  test('a price that is not a whole number of micro-dollars is refused', () => {
    expect(() => priceInForce([price(dayOf(m, 1), -1)], dayOf(m, 1))).toThrow(/priceMicros/);
    expect(() => priceInForce([price(dayOf(m, 1), 0.5)], dayOf(m, 1))).toThrow(/priceMicros/);
  });

  test('limits: each in its own period; none where untyped, stopped, or missing a part', () => {
    const a = limit(dayOf(m, 1), 100_000, { period: 'day' });
    const b = limit(dayOf(m, 10), 10_000_000_000, { period: 'stored' });
    expect(limitInForce([a, b], dayOf(m, 9))).toBe(a);
    expect(limitInForce([b, a], dayOf(m, 10))?.period).toBe('stored');
    expect(limitInForce([], dayOf(m, 10))).toBeNull();
    expect(limitInForce([a], dayOf(m, 1) - DAY)).toBeNull();
    expect(limitInForce([a, limit(dayOf(m, 5), null, { stops: true })], dayOf(m, 6))).toBeNull();
    expect(limitInForce([limit(dayOf(m, 1), 5, { stops: true })], dayOf(m, 6))).toBeNull();
    expect(limitInForce([limit(dayOf(m, 1), null)], dayOf(m, 6))).toBeNull();
    expect(limitInForce([limit(dayOf(m, 1), 5, { period: null })], dayOf(m, 6))).toBeNull();
  });

  test('property: matches the model, in any order of versions', () => {
    fc.assert(
      fc.property(
        monthArb.chain((month) =>
          fc.tuple(
            versionsArb(month, 8),
            fc.integer({ min: -45, max: 75 }),
            fc.nat(),
            fc.constant(month),
          ),
        ),
        ([versions, offset, seed, month]) => {
          const d = ledgerMonthStartMs(month) + offset * DAY;
          const got = priceInForce(shuffled(versions, seed), d);
          expect(got?.priceMicros ?? null).toBe(modelPrice(versions, d));
          expect(priceInForce(versions, d)).toBe(got);
        },
      ),
    );
  });

  test('property: a backdated version never changes a day before it, and withdrawing it restores the prior', () => {
    fc.assert(
      fc.property(
        monthArb.chain((month) =>
          fc.tuple(
            versionsArb(month),
            fc.integer({ min: -40, max: 70 }),
            fc.integer({ min: 0, max: 1_000_000 }),
            fc.integer({ min: -45, max: 75 }),
            fc.constant(month),
          ),
        ),
        ([base, vOffset, micros, dOffset, month]) => {
          const start = ledgerMonthStartMs(month);
          const v = price(start + vOffset * DAY, micros, { setAt: 99 });
          const d = start + dOffset * DAY;
          const withV = [...base, v];
          if (d < v.effectiveDay) expect(priceInForce(withV, d)).toBe(priceInForce(base, d));
          else if (base.some((b) => b.effectiveDay > v.effectiveDay && b.effectiveDay <= d)) {
            // a later version still governs its own span: v reprices only up to it
            expect(priceInForce(withV, d)).toBe(priceInForce(base, d));
          } else expect(priceInForce(withV, d)).toBe(v);
          expect(
            priceInForce(
              withV.filter((x) => x !== v),
              d,
            ),
          ).toBe(priceInForce(base, d));
        },
      ),
    );
  });
});

// ─── The month rollup ───────────────────────────────────────────────────────────────────────────

function row(month: LedgerMonth, day: number, r: Partial<LedgerMeterRow>): LedgerMeterRow {
  return { dayMs: dayOf(month, day), calls: 0, weightedCalls: 0, ...r };
}

describe('rollupMeterMonth', () => {
  const m = '2026-11';
  test('carries the provider’s own count: the newest read in the month, none when none', () => {
    const rows = [
      row(m, 2, { calls: 1, weightedCalls: 1, providerCount: 40, providerCountAt: 2_000 }),
      row(m, 1, { calls: 1, weightedCalls: 1, providerCount: 30, providerCountAt: 1_000 }),
      row(m, 3, { calls: 1, weightedCalls: 1 }),
      row('2026-12', 1, { calls: 1, weightedCalls: 1, providerCount: 99, providerCountAt: 9_000 }),
    ];
    expect(rollupMeterMonth('resend', m, rows).providerCount).toEqual({ count: 40, at: 2_000 });
    expect(rollupMeterMonth('resend', m, rows.slice(2, 3))).not.toHaveProperty('providerCount');
  });
  test('each meter reads its own field; rows outside the month are ignored', () => {
    const rows = [
      row(m, 3, { calls: 7, weightedCalls: 1.25, quantity: 60_000 }),
      row(m, 1, { calls: 2, weightedCalls: 0.1 + 0.2 }),
      row('2026-10', 31, { calls: 1_000, weightedCalls: 1_000, quantity: 1_000 }),
      row('2026-12', 1, { calls: 1_000, weightedCalls: 1_000, quantity: 1_000 }),
    ];
    expect(rollupMeterMonth('open-meteo', m, rows)).toEqual({
      meter: 'open-meteo',
      month: m,
      days: [
        { day: 1, quantity: 3 },
        { day: 3, quantity: 13 },
      ],
      total: 16,
      peak: 13,
      peakDay: 3,
    });
    expect(rollupMeterMonth('ors', m, rows).days).toEqual([
      { day: 1, quantity: 2 },
      { day: 3, quantity: 7 },
    ]);
    expect(rollupMeterMonth('resend', m, rows).total).toBe(9);
    // Fly and R2 read `quantity`, a row without one counting 0
    expect(rollupMeterMonth('fly', m, rows).days).toEqual([
      { day: 1, quantity: 0 },
      { day: 3, quantity: 60_000 },
    ]);
  });

  test('a level meter totals its newest reading; the peak is its largest, earliest on a tie', () => {
    const rows = [
      row(m, 2, { quantity: 50 }),
      row(m, 9, { quantity: 80 }),
      row(m, 5, { quantity: 80 }),
      row(m, 20, { quantity: 40 }),
    ];
    const out = rollupMeterMonth('r2', m, rows);
    expect(out.total).toBe(40);
    expect(out.peak).toBe(80);
    expect(out.peakDay).toBe(5);
  });

  test('no rows: no days, nothing counted, no peak day', () => {
    expect(rollupMeterMonth('ors', m, [])).toEqual({
      meter: 'ors',
      month: m,
      days: [],
      total: 0,
      peak: 0,
      peakDay: null,
    });
  });

  test('two rows on one day: a sum meter adds them, a level keeps the larger', () => {
    const rows = [row(m, 4, { calls: 3, quantity: 10 }), row(m, 4, { calls: 5, quantity: 30 })];
    expect(rollupMeterMonth('ors', m, rows).days).toEqual([{ day: 4, quantity: 8 }]);
    expect(rollupMeterMonth('r2', m, rows).days).toEqual([{ day: 4, quantity: 30 }]);
    expect(rollupMeterMonth('r2', m, [...rows].reverse()).days).toEqual([{ day: 4, quantity: 30 }]);
  });

  test('a quantity that is not a count, or a month that overflows, is refused', () => {
    expect(() =>
      rollupMeterMonth('open-meteo', m, [row(m, 1, { weightedCalls: Number.NaN })]),
    ).toThrow(/quantity/);
    expect(() => rollupMeterMonth('ors', m, [row(m, 1, { calls: -1 })])).toThrow(/quantity/);
    expect(() => rollupMeterMonth('fly', m, [row(m, 1, { quantity: 1.5 })])).toThrow(/quantity/);
    const huge = Number.MAX_SAFE_INTEGER;
    expect(() =>
      rollupMeterMonth('ors', m, [row(m, 1, { calls: huge }), row(m, 2, { calls: huge })]),
    ).toThrow(/MAX_SAFE_INTEGER/);
    expect(() =>
      rollupMeterMonth('ors', m, [row(m, 1, { calls: huge }), row(m, 1, { calls: huge })]),
    ).toThrow(/MAX_SAFE_INTEGER/);
  });

  const rowsArb = fc
    .record({ meter: meterArb, month: monthArb, seed: fc.nat() })
    .chain(({ meter, month, seed }) =>
      fc
        .uniqueArray(
          fc.record({
            offset: fc.integer({ min: -3, max: 33 }),
            calls: fc.integer({ min: 0, max: 100_000 }),
            weightedCalls: fc.double({ min: 0, max: 10_000, noNaN: true }),
            quantity: fc.option(fc.integer({ min: 0, max: 1e12 }), { nil: undefined }),
          }),
          { selector: (r) => r.offset, maxLength: 40 },
        )
        .map((rs) => ({
          meter,
          month,
          seed,
          rows: rs.map(
            (r): LedgerMeterRow => ({
              dayMs: ledgerMonthStartMs(month) + r.offset * DAY,
              calls: r.calls,
              weightedCalls: r.weightedCalls,
              ...(r.quantity === undefined ? {} : { quantity: r.quantity }),
            }),
          ),
        })),
    );

  test('property: order-free, idempotent, the month only, total and peak consistent', () => {
    fc.assert(
      fc.property(rowsArb, ({ meter, month, seed, rows }) => {
        const a = rollupMeterMonth(meter, month, rows);
        expect(rollupMeterMonth(meter, month, shuffled(rows, seed))).toEqual(a);
        // Rolling the rollup's own days back up gives the same month (idempotent).
        const again = rollupMeterMonth(
          meter,
          month,
          a.days.map((d) => ({
            dayMs: dayOf(month, d.day),
            calls: d.quantity,
            weightedCalls: d.quantity / 10,
            quantity: d.quantity,
          })),
        );
        expect(again).toEqual(a);
        const inMonth = rows.filter(
          (r) =>
            r.dayMs >= ledgerMonthStartMs(month) &&
            r.dayMs < ledgerMonthStartMs(addLedgerMonths(month, 1)),
        );
        expect(a.days).toHaveLength(inMonth.length);
        for (let i = 1; i < a.days.length; i++) {
          expect(a.days[i]?.day).toBeGreaterThan(a.days[i - 1]?.day as number);
        }
        const qs = a.days.map((d) => d.quantity);
        if (LEDGER_METERS[meter].measure === 'sum') expect(a.total).toBe(sum(qs));
        else expect(a.total).toBe(qs.at(-1) ?? 0);
        expect(a.peak).toBe(qs.length ? Math.max(...qs) : 0);
        expect(a.peakDay).toBe(a.days.find((d) => d.quantity === a.peak)?.day ?? null);
      }),
    );
  });
});

// ─── Estimates ──────────────────────────────────────────────────────────────────────────────────

describe('estimateMonth', () => {
  const m = '2026-11'; // 30 days

  test('a price changing on the 15th: days 1–14 at the old price, the rest at the new', () => {
    const mm = fullMonth('ors', m, 100);
    const old = price(dayOf('2026-10', 1), 1_000); // $0.001 a request
    const next = price(dayOf(m, 15), 2_000); // $0.002 from the 15th
    // 14 × 100 × 1,000 + 16 × 100 × 2,000 = 4,600,000 µ$ = 460 ¢
    expect(estimateMonth(mm, [old, next])).toEqual({
      meter: 'ors',
      month: m,
      cents: 460,
      pricedDays: 30,
      unpricedDays: 0,
      pricedQuantity: 3_000,
    });
    // Moving the boundary a day either way moves exactly one day's 100 requests between prices
    expect(estimateMonth(mm, [old, price(dayOf(m, 14), 2_000)])?.cents).toBe(470);
    expect(estimateMonth(mm, [old, price(dayOf(m, 16), 2_000)])?.cents).toBe(450);
  });

  test('rounded once a month, never a day: three half-cent days are 2¢, not 0¢', () => {
    const mm = meterMonth('ors', m, [
      { day: 1, quantity: 1 },
      { day: 2, quantity: 1 },
      { day: 3, quantity: 1 },
    ]);
    // each day is 5,000 µ$ = 0.5¢, which rounds (half to even) to 0 alone
    expect(estimateMonth(mm, [price(dayOf(m, 1), 5_000)])?.cents).toBe(2);
    // half to even on the month: 2.5¢ → 2¢, 3.5¢ → 4¢, a hair over half rounds up
    const one = meterMonth('ors', m, [{ day: 1, quantity: 1 }]);
    expect(estimateMonth(one, [price(dayOf(m, 1), 25_000)])?.cents).toBe(2);
    expect(estimateMonth(one, [price(dayOf(m, 1), 35_000)])?.cents).toBe(4);
    expect(estimateMonth(one, [price(dayOf(m, 1), 25_001)])?.cents).toBe(3);
    expect(estimateMonth(one, [price(dayOf(m, 1), 24_999)])?.cents).toBe(2);
    expect(
      estimateMonth(meterMonth('ors', m, [{ day: 1, quantity: 1 }]), [price(dayOf(m, 1), 5_000)])
        ?.cents,
    ).toBe(0);
    expect(
      estimateMonth(meterMonth('ors', m, [{ day: 1, quantity: 3 }]), [price(dayOf(m, 1), 5_000)])
        ?.cents,
    ).toBe(2);
  });

  test("Fly's machine time in ms, priced a machine-minute", () => {
    // 3 days × 2 h = 360 machine-minutes at $0.0032 = $1.152 → 115¢
    const mm = meterMonth(
      'fly',
      m,
      [1, 2, 3].map((day) => ({ day, quantity: 7_200_000 })),
    );
    expect(estimateMonth(mm, [price(dayOf(m, 1), 3_200)])?.cents).toBe(115);
  });

  test("Open-Meteo's tenths of a weighted call", () => {
    // 12,345 tenths = 1,234.5 weighted calls at $0.0001 = 12.345¢ → 12¢
    const mm = meterMonth('open-meteo', m, [{ day: 7, quantity: 12_345 }]);
    expect(estimateMonth(mm, [price(dayOf(m, 1), 100)])?.cents).toBe(12);
  });

  test('a level meter is priced per unit-month, not summed per day', () => {
    // 10 GB every day of November at $0.015 a GB-month is one GB-month × 10 = 15¢, not 30 × 15¢
    const full = fullMonth('r2', m, 10_000_000_000);
    const p = [price(dayOf(m, 1), 15_000)];
    expect(estimateMonth(full, p)?.cents).toBe(15);
    expect(estimateMonth(full, p)?.pricedQuantity).toBe(300_000_000_000);
    // Half the month read: half a unit-month (7.5¢, half to even → 8¢); unread days price nothing
    const half = meterMonth('r2', m, full.days.slice(0, 15));
    expect(estimateMonth(half, p)?.cents).toBe(8);
    // A 31-day month divides by 31: the same full-month reading costs the same
    expect(
      estimateMonth(fullMonth('r2', '2026-12', 10_000_000_000), [price(dayOf(m, 1), 15_000)])
        ?.cents,
    ).toBe(15);
    expect(
      estimateMonth(fullMonth('r2', '2027-02', 10_000_000_000), [price(dayOf(m, 1), 15_000)])
        ?.cents,
    ).toBe(15);
  });

  test('no price, or none in force on a metered day, is no estimate — never $0', () => {
    const mm = fullMonth('ors', m, 10);
    expect(estimateMonth(mm, [])).toBeNull();
    expect(estimateMonth(mm, [price(dayOf('2026-12', 1), 1_000)])).toBeNull();
    expect(estimateMonth(mm, [price(dayOf(m, 1), null, { stops: true })])).toBeNull();
    // a priced month with no quantity is no estimate either
    expect(estimateMonth(fullMonth('ors', m, 0), [price(dayOf(m, 1), 1_000)])).toBeNull();
    expect(estimateMonth(meterMonth('ors', m, []), [price(dayOf(m, 1), 1_000)])).toBeNull();
    // but a typed price of $0 is a real $0
    expect(estimateMonth(mm, [price(dayOf(m, 1), 0)])?.cents).toBe(0);
  });

  test('days priced and unpriced are counted apart, zero days neither', () => {
    const mm = meterMonth('ors', m, [
      { day: 1, quantity: 5 },
      { day: 2, quantity: 0 },
      { day: 20, quantity: 5 },
      { day: 21, quantity: 5 },
    ]);
    const e = estimateMonth(mm, [
      price(dayOf(m, 1), 10_000),
      price(dayOf(m, 10), null, { stops: true }),
      price(dayOf(m, 21), 10_000),
    ]);
    expect(e).toMatchObject({ cents: 10, pricedDays: 2, unpricedDays: 1, pricedQuantity: 10 });
  });

  test('a backdated version reprices every day since and none before', () => {
    const oct = fullMonth('ors', '2026-10', 100);
    const nov = fullMonth('ors', m, 100);
    const base = [price(dayOf('2026-10', 1), 1_000)];
    const backdated = [...base, price(dayOf(m, 10), 3_000, { setAt: 1e12 })];
    expect(estimateMonth(oct, backdated)).toEqual(estimateMonth(oct, base));
    // Nov: 9 days at 1,000 and 21 at 3,000
    expect(estimateMonth(nov, base)?.cents).toBe(300);
    expect(estimateMonth(nov, backdated)?.cents).toBe(90 + 630);
  });

  test('bigint inside: a numerator past 2^53 still prices exactly; cents past it are refused', () => {
    // 1 TB stored all month at $10,000 a GB-month: Σ q×p ≈ 3 × 10²³, the cents exactly 10⁹
    const tb = fullMonth('r2', '2026-12', 1_000_000_000_000);
    expect(estimateMonth(tb, [price(dayOf('2026-12', 1), LEDGER_MAX_PRICE_MICROS)])?.cents).toBe(
      1_000_000_000,
    );
    const absurd = meterMonth('ors', m, [{ day: 1, quantity: Number.MAX_SAFE_INTEGER }]);
    expect(() => estimateMonth(absurd, [price(dayOf(m, 1), LEDGER_MAX_PRICE_MICROS)])).toThrow(
      /MAX_SAFE_INTEGER/,
    );
    const two = meterMonth('ors', m, [
      { day: 1, quantity: Number.MAX_SAFE_INTEGER },
      { day: 2, quantity: Number.MAX_SAFE_INTEGER },
    ]);
    expect(() => estimateMonth(two, [price(dayOf(m, 1), 0)])).toThrow(/MAX_SAFE_INTEGER/);
  });

  test('a day outside the month, a day twice, or a quantity that is not a count is refused', () => {
    const p = [price(dayOf(m, 1), 1)];
    expect(() => estimateMonth(meterMonth('ors', m, [{ day: 31, quantity: 1 }]), p)).toThrow(
      /not a day/,
    );
    expect(() => estimateMonth(meterMonth('ors', m, [{ day: 0, quantity: 1 }]), p)).toThrow(
      /not a day/,
    );
    expect(() => estimateMonth(meterMonth('ors', m, [{ day: 1.5, quantity: 1 }]), p)).toThrow(
      /not a day/,
    );
    expect(() =>
      estimateMonth(
        meterMonth('ors', m, [
          { day: 2, quantity: 1 },
          { day: 2, quantity: 1 },
        ]),
        p,
      ),
    ).toThrow(/twice/);
    expect(() => estimateMonth(meterMonth('ors', m, [{ day: 2, quantity: -1 }]), p)).toThrow(
      /quantity/,
    );
  });

  test('property: equals the per-day model, rounded once through divideHalfEven', () => {
    fc.assert(
      fc.property(pricedMonthArb, ({ mm, versions }) => {
        const e = estimateMonth(mm, versions);
        expect(e?.cents ?? null).toBe(modelCents(mm, versions));
        if (e) {
          expect(e.meter).toBe(mm.meter);
          expect(e.month).toBe(mm.month);
          expect(Number.isSafeInteger(e.cents)).toBe(true);
          const metered = mm.days.filter((d) => d.quantity > 0);
          expect(e.pricedDays + e.unpricedDays).toBe(metered.length);
          expect(e.pricedQuantity).toBe(
            sum(
              metered
                .filter((d) => modelPrice(versions, dayOf(mm.month, d.day)) !== null)
                .map((d) => d.quantity),
            ),
          );
        }
      }),
    );
  });

  test('property: order of versions never matters; withdrawing one restores the prior estimate', () => {
    fc.assert(
      fc.property(
        pricedMonthArb,
        fc.nat(),
        fc.integer({ min: -40, max: 70 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        ({ mm, versions }, seed, offset, micros) => {
          expect(estimateMonth(mm, shuffled(versions, seed))).toEqual(estimateMonth(mm, versions));
          const v = price(ledgerMonthStartMs(mm.month) + offset * DAY, micros, { setAt: 99 });
          const added = [...versions, v];
          expect(
            estimateMonth(
              mm,
              added.filter((x) => x.id !== v.id),
            ),
          ).toEqual(estimateMonth(mm, versions));
        },
      ),
    );
  });

  test('property: no double counting across a boundary — the parts either side add to the whole', () => {
    fc.assert(
      fc.property(pricedMonthArb, fc.integer({ min: 1, max: 31 }), ({ mm, versions }, cut) => {
        const before = meterMonth(
          mm.meter,
          mm.month,
          mm.days.filter((d) => d.day < cut),
        );
        const after = meterMonth(
          mm.meter,
          mm.month,
          mm.days.filter((d) => d.day >= cut),
        );
        expect(modelNumerator(before, versions) + modelNumerator(after, versions)).toBe(
          modelNumerator(mm, versions),
        );
        // and the month is that whole numerator rounded once
        const whole = estimateMonth(mm, versions);
        if (whole) {
          expect(whole.cents).toBe(
            divideHalfEven(
              Number(modelNumerator(mm, versions)),
              estimateDenominator(mm.meter, mm.month),
            ),
          );
          expect(whole.pricedDays).toBe(
            (estimateMonth(before, versions)?.pricedDays ?? 0) +
              (estimateMonth(after, versions)?.pricedDays ?? 0),
          );
        }
      }),
    );
  });

  test('property: a backdated version leaves every earlier day alone', () => {
    fc.assert(
      fc.property(
        pricedMonthArb,
        fc.integer({ min: 1, max: 31 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        ({ mm, versions }, vDay, micros) => {
          const v = price(ledgerMonthStartMs(mm.month) + (vDay - 1) * DAY, micros, { setAt: 99 });
          const earlier = meterMonth(
            mm.meter,
            mm.month,
            mm.days.filter((d) => d.day < vDay),
          );
          expect(estimateMonth(earlier, [...versions, v])).toEqual(
            estimateMonth(earlier, versions),
          );
        },
      ),
    );
  });

  test('property: more usage never lowers an estimate', () => {
    fc.assert(
      fc.property(
        pricedMonthArb,
        fc.nat(),
        fc.integer({ min: 1, max: 1_000_000 }),
        ({ mm, versions }, pick, extra) => {
          const before = estimateMonth(mm, versions)?.cents ?? 0;
          const days = mm.days.map((d, i) =>
            i === pick % Math.max(1, mm.days.length) ? { ...d, quantity: d.quantity + extra } : d,
          );
          const grown = days.length ? days : [{ day: 1, quantity: extra }];
          expect(
            estimateMonth(meterMonth(mm.meter, mm.month, grown), versions)?.cents ?? 0,
          ).toBeGreaterThanOrEqual(before);
        },
      ),
    );
  });

  test('property: a level meter is a unit-month — a constant reading all month costs one month', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 200 }),
        fc.integer({ min: 0, max: 100_000 }),
        monthArb,
        (gb, micros, month) => {
          const mm = fullMonth('r2', month, gb * 1_000_000_000);
          const e = estimateMonth(mm, [price(ledgerMonthStartMs(month), micros)]);
          // gb × micros micro-dollars, once, whatever the month's length
          expect(e?.cents ?? null).toBe(gb === 0 ? null : divideHalfEven(gb * micros, 10_000));
        },
      ),
    );
  });
});

// ─── Reconciliation and totals ──────────────────────────────────────────────────────────────────

describe('reconcileLedger', () => {
  const months = ['2026-10', '2026-11', '2026-12'];

  test('an invoice replaces the estimate in what counts; the estimate stays beside it', () => {
    const cells = reconcileLedger({
      months,
      invoices: [invoice('fly', '2026-11', 1_200)],
      estimates: [estimate('fly', '2026-11', 1_500), estimate('fly', '2026-10', 900)],
    });
    expect(cells).toEqual([
      {
        column: 'fly',
        provider: 'fly',
        use: 'running',
        group: 'compute',
        month: '2026-10',
        invoicedCents: null,
        estimateCents: 900,
        counted: 'estimate',
        countedCents: 900,
      },
      {
        column: 'fly',
        provider: 'fly',
        use: 'running',
        group: 'compute',
        month: '2026-11',
        invoicedCents: 1_200,
        estimateCents: 1_500,
        counted: 'invoice',
        countedCents: 1_200,
      },
    ]);
  });

  test('several invoices in one month add up; a spread bill lands in each month it covers', () => {
    const cells = reconcileLedger({
      months,
      invoices: [
        invoice('claude', '2026-11', 2_000),
        invoice('claude', '2026-11', 500),
        invoice('claude', '2026-09', 1_200, { monthsCovered: 3 }),
      ],
      estimates: [],
    });
    expect(cells.map((c) => [c.month, c.invoicedCents, c.countedCents])).toEqual([
      ['2026-10', 400, 400],
      ['2026-11', 2_900, 2_900],
    ]);
  });

  test('a zero-cent part still covers its month, so the invoice still replaces the estimate', () => {
    const cells = reconcileLedger({
      months,
      invoices: [invoice('resend', '2026-10', 1, { monthsCovered: 3 })],
      estimates: [estimate('resend', '2026-11', 700)],
    });
    expect(cells.find((c) => c.month === '2026-11')).toMatchObject({
      invoicedCents: 0,
      estimateCents: 700,
      counted: 'invoice',
      countedCents: 0,
    });
  });

  test('columns: providers in picker order, Other bills by use then name, each under its own use', () => {
    const cells = reconcileLedger({
      months: ['2026-11'],
      invoices: [
        invoice('other', '2026-11', 300, { otherName: 'Notion', otherUse: 'running', id: 'b' }),
        invoice('other', '2026-11', 100, { otherName: 'Linear', otherUse: 'tooling', id: 'c' }),
        invoice('other', '2026-11', 200, { otherName: ' linear', otherUse: 'running', id: 'z' }),
        invoice('github', '2026-11', 50),
        invoice('convex', '2026-11', 25),
      ],
      estimates: [estimate('open-meteo', '2026-11', 10), estimate('r2', '2026-11', 5)],
    });
    expect(cells.map((c) => [c.column, c.use, c.group, c.countedCents])).toEqual([
      ['convex', 'running', 'hosting', 25],
      ['cloudflare', 'running', 'hosting', 5],
      ['openMeteo', 'running', 'hosting', 10],
      ['github', 'tooling', 'tooling', 50],
      // Two bills named Linear that disagree on use are two columns, never one tag for both.
      ['other:running:linear', 'running', 'hosting', 200],
      ['other:running:notion', 'running', 'hosting', 300],
      ['other:tooling:linear', 'tooling', 'tooling', 100],
    ]);
  });

  test('Other columns sort by name whatever order they arrive in', () => {
    const names = ['mid', 'zeta', 'alpha', 'beta', 'omega'];
    for (const order of [names, [...names].reverse()]) {
      const cells = reconcileLedger({
        months: ['2026-11'],
        invoices: order.map((n) =>
          invoice('other', '2026-11', 10, { otherName: n, otherUse: 'tooling' }),
        ),
        estimates: [],
      });
      expect(cells.map((c) => c.column)).toEqual(
        ['alpha', 'beta', 'mid', 'omega', 'zeta'].map((n) => `other:tooling:${n}`),
      );
    }
  });

  test('months asked for in any order or twice come back once, oldest first; others are dropped', () => {
    const cells = reconcileLedger({
      months: ['2026-12', '2026-10', '2026-12'],
      invoices: [invoice('zed', '2026-10', 100, { monthsCovered: 4 })],
      estimates: [estimate('ors', '2027-01', 5)],
    });
    expect(cells.map((c) => c.month)).toEqual(['2026-10', '2026-12']);
  });

  test('the same invoice or the same meter-month twice is refused (it would count twice)', () => {
    const inv = invoice('zed', '2026-10', 100);
    expect(() => reconcileLedger({ months, invoices: [inv, inv], estimates: [] })).toThrow(/twice/);
    expect(() =>
      reconcileLedger({
        months,
        invoices: [],
        estimates: [estimate('ors', '2026-10', 1), estimate('ors', '2026-10', 2)],
      }),
    ).toThrow(/twice/);
    expect(() =>
      reconcileLedger({ months, invoices: [], estimates: [estimate('ors', '2026-10', -1)] }),
    ).toThrow(/estimate cents/);
  });

  test('property: invoice replaces, never adds; estimate shown unchanged; order-free; cents conserved', () => {
    fc.assert(
      fc.property(ledgerArb, fc.nat(), ({ months: ms, invoices, estimates }, seed) => {
        const cells = reconcileLedger({ months: ms, invoices, estimates });
        expect(
          reconcileLedger({
            months: shuffled(ms, seed),
            invoices: shuffled(invoices, seed + 1),
            estimates: shuffled(estimates, seed + 2),
          }),
        ).toEqual(cells);
        const inWindow = new Set(ms);
        for (const c of cells) {
          expect(inWindow.has(c.month)).toBe(true);
          const parts = invoices
            .flatMap(spreadInvoice)
            .filter((p) => p.column === c.column && p.month === c.month);
          const est = estimates.filter(
            (e) => e.month === c.month && LEDGER_METERS[e.meter].provider === c.column,
          );
          expect(c.invoicedCents).toBe(parts.length ? sum(parts.map((p) => p.cents)) : null);
          expect(c.estimateCents).toBe(est.length ? sum(est.map((e) => e.cents)) : null);
          if (c.invoicedCents !== null) {
            expect(c.counted).toBe('invoice');
            expect(c.countedCents).toBe(c.invoicedCents);
          } else {
            expect(c.counted).toBe('estimate');
            expect(c.countedCents).toBe(c.estimateCents);
          }
        }
        // every in-window cent of every invoice lands in exactly one cell
        const partsInWindow = invoices.flatMap(spreadInvoice).filter((p) => inWindow.has(p.month));
        expect(sum(cells.map((c) => c.invoicedCents ?? 0))).toBe(
          sum(partsInWindow.map((p) => p.cents)),
        );
        // a column-month appears once
        expect(new Set(cells.map((c) => `${c.column} ${c.month}`)).size).toBe(cells.length);
      }),
    );
  });
});

describe('ledgerTotals', () => {
  test('totals by use, group, month and column; invoiced and estimated add to counted', () => {
    const months = ['2026-10', '2026-11'];
    const cells = reconcileLedger({
      months,
      invoices: [
        invoice('apple', '2026-10', 9_900, { monthsCovered: 12 }),
        invoice('fly', '2026-11', 400),
      ],
      estimates: [
        estimate('fly', '2026-10', 300),
        estimate('fly', '2026-11', 999),
        estimate('ors', '2026-11', 50),
      ],
    });
    expect(ledgerTotals(cells, months)).toEqual({
      countedCents: 825 + 825 + 300 + 400 + 50,
      invoicedCents: 825 + 825 + 400,
      estimatedCents: 350,
      byUse: { running: 750, tooling: 1_650 },
      byGroup: { hosting: 50, ai: 0, compute: 700, tooling: 1_650 },
      byMonth: [
        { month: '2026-10', cents: 1_125 },
        { month: '2026-11', cents: 1_275 },
      ],
      byMonthGroup: [
        { month: '2026-10', group: 'compute', cents: 300 },
        { month: '2026-10', group: 'tooling', cents: 825 },
        { month: '2026-11', group: 'hosting', cents: 50 },
        { month: '2026-11', group: 'compute', cents: 400 },
        { month: '2026-11', group: 'tooling', cents: 825 },
      ],
      byColumn: [
        { column: 'apple', cents: 1_650 },
        { column: 'fly', cents: 700 },
        { column: 'ors', cents: 50 },
      ],
    });
  });

  test('nothing: every month at zero, no columns', () => {
    const t = ledgerTotals([], ['2026-11', '2026-10']);
    expect(t.countedCents).toBe(0);
    expect(t.byMonth).toEqual([
      { month: '2026-10', cents: 0 },
      { month: '2026-11', cents: 0 },
    ]);
    expect(t.byColumn).toEqual([]);
    expect(t.byMonthGroup).toEqual([]);
    expect(Object.values(t.byGroup)).toEqual(LEDGER_GROUPS.map(() => 0));
    expect(Object.keys(t.byUse)).toEqual([...LEDGER_USES]);
  });

  test('a cell outside the months, or counting nothing, is skipped; a bad cell is refused', () => {
    const cell: LedgerCell = {
      column: 'zed',
      provider: 'zed',
      use: 'tooling',
      group: 'tooling',
      month: '2026-11',
      invoicedCents: 10,
      estimateCents: null,
      counted: 'invoice',
      countedCents: 10,
    };
    expect(ledgerTotals([cell], ['2026-10']).countedCents).toBe(0);
    expect(
      ledgerTotals([{ ...cell, counted: null, countedCents: 0, invoicedCents: null }], ['2026-11'])
        .byColumn,
    ).toEqual([]);
    expect(() => ledgerTotals([{ ...cell, countedCents: -1 }], ['2026-11'])).toThrow(
      /counted cents/,
    );
    expect(() =>
      ledgerTotals(
        [cell, { ...cell, column: 'github' }].map((c) => ({
          ...c,
          countedCents: Number.MAX_SAFE_INTEGER,
        })),
        ['2026-11'],
      ),
    ).toThrow(/MAX_SAFE_INTEGER/);
  });

  test('ties in a column total keep the picker order', () => {
    const cells = reconcileLedger({
      months: ['2026-11'],
      invoices: [invoice('github', '2026-11', 100), invoice('convex', '2026-11', 100)],
      estimates: [],
    });
    expect(ledgerTotals(cells, ['2026-11']).byColumn.map((c) => c.column)).toEqual([
      'convex',
      'github',
    ]);
  });

  test('property: totals equal a recount, in any order of cells', () => {
    fc.assert(
      fc.property(ledgerArb, fc.nat(), ({ months, invoices, estimates }, seed) => {
        const cells = reconcileLedger({ months, invoices, estimates });
        const t = ledgerTotals(cells, months);
        expect(ledgerTotals(shuffled(cells, seed), shuffled(months, seed))).toEqual(t);
        const counted = sum(cells.map((c) => c.countedCents));
        expect(t.countedCents).toBe(counted);
        expect(t.invoicedCents + t.estimatedCents).toBe(counted);
        expect(sum(t.byMonth.map((m) => m.cents))).toBe(counted);
        expect(sum(Object.values(t.byUse))).toBe(counted);
        expect(sum(Object.values(t.byGroup))).toBe(counted);
        expect(sum(t.byColumn.map((c) => c.cents))).toBe(counted);
        // Each month's group split adds to its month, holds no zero, and keeps month then group order.
        for (const m of t.byMonth) {
          const parts = t.byMonthGroup.filter((g) => g.month === m.month);
          expect(sum(parts.map((g) => g.cents))).toBe(m.cents);
          for (const g of LEDGER_GROUPS) {
            const of = cells.filter((c) => c.month === m.month && c.group === g);
            const want = sum(of.map((c) => c.countedCents));
            expect(parts.find((p) => p.group === g)?.cents ?? 0).toBe(want);
          }
        }
        expect(t.byMonthGroup.every((g) => g.cents > 0)).toBe(true);
        const order = t.byMonthGroup.map((g) => `${g.month}|${LEDGER_GROUPS.indexOf(g.group)}`);
        expect(order).toEqual([...order].sort());
        expect(t.byMonth.map((m) => m.month)).toEqual([...months].sort());
        for (let i = 1; i < t.byColumn.length; i++) {
          expect(t.byColumn[i]?.cents).toBeLessThanOrEqual(t.byColumn[i - 1]?.cents as number);
        }
      }),
    );
  });

  test('property: monotonic — more usage, or an invoice where one already counts, never lowers a total', () => {
    fc.assert(
      fc.property(
        ledgerArb,
        invoiceArb,
        meterArb,
        fc.integer({ min: 0, max: 12 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        ({ months, invoices, estimates }, extra, meter, mi, more) => {
          const total = (inv: LedgerInvoiceInput[], est: LedgerEstimate[]) =>
            ledgerTotals(reconcileLedger({ months, invoices: inv, estimates: est }), months);
          const base = total(invoices, estimates);
          // a larger estimate (more usage) never lowers anything
          const month = months[mi % months.length] as LedgerMonth;
          const key = `${meter} ${month}`;
          const grown = estimates.some((e) => `${e.meter} ${e.month}` === key)
            ? estimates.map((e) =>
                `${e.meter} ${e.month}` === key ? { ...e, cents: e.cents + more } : e,
              )
            : [...estimates, estimate(meter, month, more)];
          expect(total(invoices, grown).countedCents).toBeGreaterThanOrEqual(base.countedCents);
          // another invoice never lowers what invoices count…
          const moreInvoices = [...invoices, extra];
          const withExtra = total(moreInvoices, estimates);
          expect(withExtra.invoicedCents).toBeGreaterThanOrEqual(base.invoicedCents);
          // …and never lowers the total where nothing is estimated (it replaces an estimate, by rule)
          expect(total(moreInvoices, []).countedCents).toBeGreaterThanOrEqual(
            total(invoices, []).countedCents,
          );
        },
      ),
    );
  });
});

// ─── The reprice preview ────────────────────────────────────────────────────────────────────────

describe('repricePreview', () => {
  const oct = fullMonth('fly', '2026-10', 600_000); // 10 machine-minutes a day
  const nov = fullMonth('fly', '2026-11', 600_000);
  const dec = fullMonth('fly', '2026-12', 600_000);

  test('a backdated price: exactly its days to the next version, and the dollars it moves', () => {
    const v1 = price(dayOf('2026-10', 1), 3_200);
    const v2 = price(dayOf('2026-12', 1), 4_000);
    const draft = {
      effectiveDay: dayOf('2026-10', 20),
      priceMicros: 6_400,
      stops: false,
      setAt: 1e12,
    };
    const p = repricePreview({ meter: 'fly', months: [dec, nov, oct], versions: [v1, v2], draft });
    expect(p).toEqual({
      meter: 'fly',
      from: dayOf('2026-10', 20),
      to: dayOf('2026-11', 30),
      days: 12 + 30,
      quantity: 42 * 600_000,
      // Oct: 31 days × 10 min × 3,200 = 99.2¢ → 99; Nov: 300 × 3,200 = 96¢
      beforeCents: 99 + 96,
      // Oct: 19 × 10 × 3,200 + 12 × 10 × 6,400 = 1,376,000 µ$ → 138¢ (137.6); Nov: 300 × 6,400 = 192¢
      afterCents: 138 + 192,
      months: ['2026-10', '2026-11'],
    });
    // preview equals apply
    const after = [v1, v2, { id: 'saved', ...draft }];
    for (const mm of [oct, nov, dec]) {
      const delta =
        (estimateMonth(mm, after)?.cents ?? 0) - (estimateMonth(mm, [v1, v2])?.cents ?? 0);
      if (mm === dec) expect(delta).toBe(0);
    }
  });

  test('a stop: the days it would unprice, after-cents without them', () => {
    const v1 = price(dayOf('2026-11', 1), 3_200);
    const p = repricePreview({
      meter: 'fly',
      months: [nov],
      versions: [v1],
      draft: { effectiveDay: dayOf('2026-11', 16), priceMicros: null, stops: true, setAt: 1e12 },
    });
    expect(p).toMatchObject({ days: 15, beforeCents: 96, afterCents: 48, months: ['2026-11'] });
  });

  test('a draft that reprices no metered day: days 0, equal cents, no span', () => {
    const v1 = price(dayOf('2026-11', 1), 3_200);
    const later = { effectiveDay: dayOf('2027-01', 1), priceMicros: 1, stops: false, setAt: 1e12 };
    expect(repricePreview({ meter: 'fly', months: [nov], versions: [v1], draft: later })).toEqual({
      meter: 'fly',
      from: null,
      to: null,
      days: 0,
      quantity: 0,
      beforeCents: 0,
      afterCents: 0,
      months: [],
    });
    // one overruled by a version set later the same day governs nothing either
    const sameDay = price(dayOf('2026-11', 10), 9_000, { setAt: 2e12 });
    const overruled = {
      effectiveDay: dayOf('2026-11', 10),
      priceMicros: 1,
      stops: false,
      setAt: 1e12,
    };
    expect(
      repricePreview({ meter: 'fly', months: [nov], versions: [v1, sameDay], draft: overruled })
        .days,
    ).toBe(0);
    // zero-quantity days are not metered days
    const idle = fullMonth('fly', '2026-11', 0);
    expect(repricePreview({ meter: 'fly', months: [idle], versions: [], draft: later }).days).toBe(
      0,
    );
  });

  test('a month of another meter, or a month twice, is refused', () => {
    const draft = { effectiveDay: 0, priceMicros: 1, stops: false, setAt: 1 };
    expect(() => repricePreview({ meter: 'ors', months: [nov], versions: [], draft })).toThrow(
      /not ors/,
    );
    expect(() => repricePreview({ meter: 'fly', months: [nov, nov], versions: [], draft })).toThrow(
      /twice/,
    );
  });

  test('property: preview equals apply — days are the ones it governs, cents move the total exactly', () => {
    const arb = fc
      .record({ meter: meterArb, first: monthArb, n: fc.integer({ min: 1, max: 4 }) })
      .chain(({ meter, first, n }) => {
        const ms = Array.from({ length: n }, (_, i) => addLedgerMonths(first, i));
        return fc.record({
          meter: fc.constant(meter),
          months: fc.tuple(...ms.map((m) => daysArb(m).map((days) => meterMonth(meter, m, days)))),
          versions: versionsArb(first, 5),
          draftOffset: fc.integer({ min: -40, max: 130 }),
          draftPrice: fc.option(fc.integer({ min: 0, max: 1_000_000 }), { freq: 4 }),
          stops: fc.boolean(),
          setAt: fc.integer({ min: 0, max: 6 }),
        });
      });
    fc.assert(
      fc.property(arb, ({ meter, months, versions, draftOffset, draftPrice, stops, setAt }) => {
        const draft = {
          effectiveDay:
            ledgerMonthStartMs((months[0] as LedgerMeterMonth).month) + draftOffset * DAY,
          priceMicros: draftPrice,
          stops,
          setAt,
        };
        const p = repricePreview({ meter, months, versions, draft });
        const saved: LedgerPriceVersion = { id: '\u0000draft', ...draft };
        const after = [...versions, saved];
        // apply: the season's total moves by exactly after − before
        const total = (vs: LedgerPriceVersion[]) =>
          sum(months.map((mm) => estimateMonth(mm, vs)?.cents ?? 0));
        expect(total(after) - total(versions)).toBe(p.afterCents - p.beforeCents);
        // the days: metered days whose governing version is the draft (sort model)
        const governed: number[] = [];
        let qty = 0;
        for (const mm of months) {
          for (const d of mm.days) {
            if (d.quantity === 0) continue;
            const ms = dayOf(mm.month, d.day);
            const sorted = [...after].sort(
              (a, b) =>
                b.effectiveDay - a.effectiveDay || b.setAt - a.setAt || (b.id > a.id ? 1 : -1),
            );
            if (sorted.find((x) => x.effectiveDay <= ms) === saved) {
              governed.push(ms);
              qty += d.quantity;
            }
          }
        }
        expect(p.days).toBe(governed.length);
        expect(p.quantity).toBe(qty);
        expect(p.from).toBe(governed.length ? Math.min(...governed) : null);
        expect(p.to).toBe(governed.length ? Math.max(...governed) : null);
        // untouched months don't move; the draft never reaches back before its own day
        for (const mm of months) {
          if (!p.months.includes(mm.month)) {
            expect(estimateMonth(mm, after)).toEqual(estimateMonth(mm, versions));
          }
        }
        if (p.from !== null) expect(p.from).toBeGreaterThanOrEqual(draft.effectiveDay);
        if (p.days === 0) expect(p.afterCents).toBe(p.beforeCents);
      }),
    );
  });
});
