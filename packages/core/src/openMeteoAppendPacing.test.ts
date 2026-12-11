import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  APPEND_WEIGHTED_PER_HOUR,
  appendCostBound,
  appendPauseMs,
  appendWindowBound,
  COLD_START_WEIGHTED_PER_RUN,
  coldFits,
  coldReachDays,
  MAX_COLD_PAST_DAYS,
  OPEN_METEO_DAYS_PER_UNIT,
} from './openMeteoAppendPacing';
import { OPEN_METEO_PAID_TRIGGER_PER_DAY } from './openMeteoQuota';

const HOUR = 3_600_000;
const DAY = 86_400_000;

/** Open-Meteo's weight for the archive's 12 variables over `days` days. */
const weightOf = (days: number) => Math.ceil(days / OPEN_METEO_DAYS_PER_UNIT) * 1.2;

describe('appendPauseMs (Ma47: the rate)', () => {
  it('spaces batch starts by their weight at the rate', () => {
    // 48 weighted at 3,000 an hour is 57.6 s from the batch's start.
    expect(appendPauseMs(0, 48, 10_000)).toBe(47_600);
    // A batch that already took that long goes on at once.
    expect(appendPauseMs(0, 48, 60_000)).toBe(0);
    expect(appendPauseMs(0, 0, 0)).toBe(0);
    expect(appendPauseMs(0, Number.NaN, 0)).toBe(0);
    expect(appendPauseMs(Number.NaN, 48, 0)).toBe(0);
    expect(appendPauseMs(0, 48, 0, 0)).toBe(0);
  });

  it('holds any window to the rate plus two batches, however long the batches take', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            // A batch's weight: up to 40 cells at 2.4.
            weight: fc.double({ min: 0, max: 96, noNaN: true }),
            // How long its requests took.
            durationMs: fc.integer({ min: 0, max: 10 * 60_000 }),
            // The scheduler starts a paused batch late, never early.
            lateMs: fc.integer({ min: 0, max: 30_000 }),
          }),
          { minLength: 1, maxLength: 120 },
        ),
        fc.integer({ min: 60_000, max: 2 * HOUR }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (batches, windowMs, where) => {
          const spans: { start: number; end: number; weight: number }[] = [];
          let start = 0;
          for (const b of batches) {
            const end = start + b.durationMs;
            spans.push({ start, end, weight: b.weight });
            start = end + appendPauseMs(start, b.weight, end) + b.lateMs;
          }
          const last = spans[spans.length - 1]?.end ?? 0;
          const from = where * Math.max(0, last - windowMs);
          const to = from + windowMs;
          // Every batch whose requests could fall in the window counts whole.
          const asked = spans
            .filter((s) => s.end >= from && s.start <= to)
            .reduce((n, s) => n + s.weight, 0);
          const heaviest = Math.max(...batches.map((b) => b.weight));
          expect(asked).toBeLessThanOrEqual(appendWindowBound(windowMs, heaviest) + 1e-6);
        },
      ),
    );
  });

  it('keeps an hour under 5,000 and a minute under 600 for the heaviest batch the append makes', () => {
    const heaviest = 40 * weightOf(MAX_COLD_PAST_DAYS + 1);
    expect(appendWindowBound(HOUR, heaviest)).toBeLessThan(5_000 * 0.7);
    expect(appendWindowBound(60_000, heaviest)).toBeLessThan(600 / 2);
  });
});

describe('coldReachDays (Ma40: nothing lost by waiting)', () => {
  it('reaches back to the oldest day its tier holds, within two units', () => {
    const today = 100 * DAY;
    expect(coldReachDays(today, null, 14)).toBe(14);
    expect(coldReachDays(today, today - 14 * DAY, 14)).toBe(14);
    expect(coldReachDays(today, today - 16 * DAY, 14)).toBe(16);
    // A tier holding a recent day only still reaches the season's fortnight.
    expect(coldReachDays(today, today - 2 * DAY, 14)).toBe(14);
    expect(coldReachDays(today, today - 60 * DAY, 14)).toBe(MAX_COLD_PAST_DAYS);
    expect(coldReachDays(Number.NaN, today, 14)).toBe(14);
    expect(coldReachDays(today, Number.NaN, 14)).toBe(14);
    expect(coldReachDays(today, null, 400)).toBe(MAX_COLD_PAST_DAYS);
    expect(coldReachDays(today, null, 0)).toBe(1);
  });

  it('every reach a cold cell asks costs the same two units', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 400 }),
        fc.option(fc.integer({ min: 0, max: 400 }), { nil: null }),
        (todayN, oldestN) => {
          const reach = coldReachDays(todayN * DAY, oldestN === null ? null : oldestN * DAY, 14);
          expect(reach).toBeGreaterThanOrEqual(14);
          expect(reach).toBeLessThanOrEqual(MAX_COLD_PAST_DAYS);
          expect(weightOf(reach + 1)).toBeCloseTo(2.4);
        },
      ),
    );
  });
});

describe('coldFits', () => {
  it('admits up to the budget, exactly reaching it included', () => {
    expect(coldFits(0, 2.4)).toBe(true);
    expect(coldFits(COLD_START_WEIGHTED_PER_RUN - 2.4, 2.4)).toBe(true);
    expect(coldFits(COLD_START_WEIGHTED_PER_RUN - 2.3, 2.4)).toBe(false);
  });
});

describe('appendCostBound (Run now, D158)', () => {
  it('is the routine cost, plus half the cold budget when a cold start may run', () => {
    expect(appendCostBound(3_043, 1.2, false)).toBeCloseTo(3_651.6);
    expect(appendCostBound(3_043, 1.2, true)).toBeCloseTo(3_651.6 + 1_500);
    expect(appendCostBound(10, 1.2, true)).toBeCloseTo(24);
    expect(appendCostBound(Number.NaN, 1.2, true)).toBe(0);
    expect(appendCostBound(10, Number.NaN, false)).toBe(0);
  });
});

/**
 * **A whole cold start, day by day** — the numbers the register rows (Ma40, Ma47) ask about, for
 * the corpus's ~3,043 filter cells. What the day spends, and how many days until every cell holds
 * the same window as if all had been asked on the first.
 */
function simulateColdStart(cells: number) {
  const days: { spent: number; cold: number; warm: number; deferred: number }[] = [];
  let reached = 0;
  for (let day = 0; reached < cells && day < 30; day++) {
    let spent = 0;
    let coldSpent = 0;
    let cold = 0;
    let deferred = 0;
    const warm = reached;
    spent += warm * weightOf(4);
    const reach = coldReachDays(day * DAY, reached === 0 ? null : -14 * DAY, 14);
    const w = weightOf(reach + 1);
    for (let c = reached; c < cells; c++) {
      if (coldFits(coldSpent, w)) {
        coldSpent += w;
        cold++;
      } else deferred++;
    }
    spent += coldSpent;
    reached += cold;
    days.push({ spent, cold, warm, deferred });
  }
  return days;
}

describe('a cold start over the corpus (Ma40, Ma47)', () => {
  it('reaches every cell in three days, no day past 4,600 weighted', () => {
    const days = simulateColdStart(3_043);
    expect(days).toHaveLength(3);
    for (const d of days) {
      expect(d.spent).toBeLessThan(4_600);
      // The rest of a day (bays, hazards, the season watch, drawer opens: ~1,000) still fits D158.
      expect(d.spent + 1_000).toBeLessThan(OPEN_METEO_PAID_TRIGGER_PER_DAY);
    }
    expect(days.map((d) => d.cold)).toEqual([1_250, 1_250, 543]);
    // At the rate, the heaviest day's append is done in about an hour and a half.
    const heaviest = Math.max(...days.map((d) => d.spent));
    expect(heaviest / APPEND_WEIGHTED_PER_HOUR).toBeLessThan(1.6);
  });

  it('a cold start of any size never spends a day past the routine appends plus the cold budget', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000 }), (cells) => {
        for (const d of simulateColdStart(cells)) {
          expect(d.spent).toBeLessThanOrEqual(
            d.warm * weightOf(4) + COLD_START_WEIGHTED_PER_RUN + 1e-6,
          );
        }
      }),
    );
  });
});
