import { LEDGER_METERS, type LedgerLimitPeriod, type LedgerMeterKey } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';

import { costFromTotals } from '../overview/overviewData';
import { type HealthPageInputs, quotasOf } from './health/healthModel';
import {
  LEDGER_NOW,
  type LedgerRecordFixture,
  ledgerRate,
  ledgerSeasonOf,
  ledgerTotalsOf,
  meterMonth,
} from './ledger/ledgerFixtures';
import { freeTiersOf } from './ledger/ledgerModel';
import { limitTone } from './ledgerLimits';
import { meterFacts } from './weather/weatherModel';

/**
 * **One limit, one state, one tone — wherever it's drawn** (B01-8f-2). The ledger's *Free tiers*,
 * Health's *Quotas & spend*, Weather's meter and the Overview's cost block each draw a typed limit
 * through `meterLimitFacts`; for the same record — the same typed limit and the same count — they
 * must agree on whether a bar is drawn and on its tone (amber from 70 %, red at the limit).
 */

const DAY_OF_NOW = new Date(LEDGER_NOW).getUTCDate();
const MONTH_OF_NOW = '2026-10';

/** A record holding `meter`'s typed limit and one day's count (today's), in the meter's units. */
function recordOf(
  meter: LedgerMeterKey,
  period: LedgerLimitPeriod,
  limitUnits: number,
  countUnits: number,
): LedgerRecordFixture {
  const per = LEDGER_METERS[meter].basePerUnit;
  return {
    invoices: [],
    rates: [ledgerRate({ meter, kind: 'limit', limitBase: limitUnits * per, period })],
    meterMonths: [
      meterMonth(meter, MONTH_OF_NOW, [{ day: DAY_OF_NOW, quantity: countUnits * per }]),
    ],
    computedAt: LEDGER_NOW,
  };
}

function healthInputs(
  record: LedgerRecordFixture,
  orsToday: number,
  openMeteoToday: number,
): HealthPageInputs {
  return {
    ledger: ledgerTotalsOf(record),
    ledgerAccess: 'read',
    openMeteoToday,
    meters: {
      ors: { today: orsToday, history: [] },
      fly: { machineMinutes: null, season: null },
    },
  } as unknown as HealthPageInputs;
}

const arb = fc.record({
  period: fc.constantFrom<LedgerLimitPeriod>('day', 'month'),
  limit: fc.integer({ min: 1, max: 100_000 }),
  count: fc.integer({ min: 0, max: 200_000 }),
});

describe('a typed limit draws the same state and tone on every page', () => {
  test('ORS: the ledger’s Free tiers and Health’s Quotas agree', () => {
    fc.assert(
      fc.property(arb, ({ period, limit, count }) => {
        const record = recordOf('ors', period, limit, count);
        const row = freeTiersOf(ledgerSeasonOf(record), LEDGER_NOW).find((r) => r.meter === 'ors');
        const cell = quotasOf(healthInputs(record, count, 0)).find((c) => c.id === 'ors');
        if (row === undefined || cell === undefined || cell.id !== 'ors') throw new Error('row');
        const want = limitTone(count, limit);
        expect(cell.limit.kind).toBe('bar');
        expect(row.limit.value).toBe(count);
        expect(row.limit.tone).toBe(want);
        expect(cell.limit.kind === 'bar' && cell.limit.tone).toBe(want);
      }),
    );
  });

  test('Open-Meteo: the ledger’s Free tiers, Health’s Quotas and Weather’s meter agree', () => {
    fc.assert(
      fc.property(arb, ({ period, limit, count }) => {
        const record = recordOf('open-meteo', period, limit, count);
        const totals = ledgerTotalsOf(record);
        const row = freeTiersOf(ledgerSeasonOf(record), LEDGER_NOW).find(
          (r) => r.meter === 'open-meteo',
        );
        const cell = quotasOf(healthInputs(record, 0, count)).find((c) => c.id === 'openMeteo');
        const weather = meterFacts(
          { weighted: count } as never,
          null,
          null,
          totals.limits,
          (totals.metersThisMonth[0]?.total ?? 0) / LEDGER_METERS['open-meteo'].basePerUnit,
        );
        if (row === undefined || cell === undefined || cell.id !== 'openMeteo') {
          throw new Error('row');
        }
        const want = limitTone(count, limit);
        expect(row.limit.tone).toBe(want);
        expect(cell.meter.tone).toBe(want);
        expect(weather.tone).toBe(want);
        expect(weather.limit.kind).toBe('bar');
      }),
    );
  });

  test('a month limit on the Overview’s cost block takes the same tone', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 0, max: 200_000 }),
        (limit, count) => {
          const record = recordOf('resend', 'month', limit, count);
          const row = freeTiersOf(ledgerSeasonOf(record), LEDGER_NOW).find(
            (r) => r.meter === 'resend',
          );
          const service = costFromTotals(ledgerTotalsOf(record), LEDGER_NOW)?.services.find(
            (s) => s.id === 'resend',
          );
          const want = limitTone(count, limit);
          expect(row?.limit.tone).toBe(want);
          expect(service?.meter?.tone).toBe(want);
        },
      ),
    );
  });

  test('the line itself: amber from 70 %, red at the limit', () => {
    expect(limitTone(69, 100)).toBe('default');
    expect(limitTone(70, 100)).toBe('warn');
    expect(limitTone(99, 100)).toBe('warn');
    expect(limitTone(100, 100)).toBe('bad');
  });
});
