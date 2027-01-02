import fc from 'fast-check';
import { describe, expect, it, test } from 'vitest';
import {
  CEILING_PROVIDERS,
  CEILINGS,
  ceilingReached,
  ceilingRefusal,
  countTake,
  decideTake,
  ISOCHRONES,
  type IsochroneAsker,
  isLimitAction,
  isLimitRefusal,
  isochroneRefusal,
  LIMIT_ACTIONS,
  LIMITS,
  type LimitRule,
  limitRefusal,
  limitRefusalIn,
  nextUtcDayMs,
  waitWords,
} from './rateLimits';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Apply takes in order, as a serialized run of mutations would: the stored stamps, and what was let in. */
function run(rule: LimitRule, takes: readonly { now: number; cost: number }[]) {
  let stored: number[] = [];
  const accepted: number[] = [];
  const decisions = takes.map(({ now, cost }) => {
    const d = decideTake(stored, now, cost, rule);
    if (d.ok) {
      stored = d.stamps;
      for (let i = 0; i < cost; i++) accepted.push(d.at);
    }
    return d;
  });
  return { stored, accepted, decisions };
}

const ruleArb = fc.record({
  max: fc.integer({ min: 1, max: 30 }),
  windowMs: fc.constantFrom(MINUTE, HOUR, DAY, 7),
});
const takeArb = (spread: number) =>
  fc.record({
    now: fc.integer({ min: 1_700_000_000_000, max: 1_700_000_000_000 + spread }),
    cost: fc.integer({ min: 0, max: 4 }),
  });

describe('the window math', () => {
  it('never lets more than max into any window, in any order of arrival (clocks out of order too)', () => {
    fc.assert(
      fc.property(ruleArb, fc.array(takeArb(3 * DAY), { maxLength: 80 }), (rule, takes) => {
        const { stored, accepted } = run(rule, takes);
        expect(stored.length).toBeLessThanOrEqual(rule.max);
        const sorted = [...accepted].sort((a, b) => a - b);
        for (const start of sorted) {
          const inside = sorted.filter((t) => t >= start && t < start + rule.windowMs).length;
          expect(inside).toBeLessThanOrEqual(rule.max);
        }
      }),
      { numRuns: 2_000 },
    );
  });

  it('counts a take no earlier than its clock, nor than anything already counted', () => {
    fc.assert(
      fc.property(ruleArb, fc.array(takeArb(HOUR), { maxLength: 40 }), (rule, takes) => {
        let stored: number[] = [];
        for (const { now, cost } of takes) {
          const d = decideTake(stored, now, cost, rule);
          if (!d.ok) continue;
          expect(d.at).toBeGreaterThanOrEqual(now);
          for (const t of stored) expect(d.at).toBeGreaterThanOrEqual(t);
          expect(d.expiresAt).toBe(d.at + rule.windowMs);
          stored = d.stamps;
        }
      }),
    );
  });

  it('counts a take that is never refused: as decided when it fits, else the newest max kept', () => {
    fc.assert(
      fc.property(
        ruleArb,
        fc.array(takeArb(2 * DAY), { maxLength: 60 }),
        takeArb(2 * DAY),
        (rule, takes, take) => {
          const { stored } = run(rule, takes);
          const now = Math.max(take.now, ...takes.map((t) => t.now));
          const counted = countTake(stored, now, take.cost, rule);
          const decided = decideTake(stored, now, take.cost, rule);
          if (decided.ok) {
            expect(counted).toEqual(decided);
            return;
          }
          expect(counted.stamps.length).toBeLessThanOrEqual(rule.max);
          expect(counted.stamps).toEqual([...counted.stamps].sort((a, b) => a - b));
          // The take itself is in it, as far as the line's length allows.
          const own = counted.stamps.filter((t) => t === counted.at).length;
          expect(own).toBeGreaterThanOrEqual(Math.min(take.cost, rule.max));
          expect(counted.expiresAt).toBe(counted.at + rule.windowMs);
          // And the next plain take is refused until the window clears.
          expect(decideTake(counted.stamps, counted.at, 1, rule).ok).toBe(false);
        },
      ),
      { numRuns: 2_000 },
    );
  });

  it('says exactly when to try again: refused a moment before, let in at that time', () => {
    fc.assert(
      fc.property(
        ruleArb,
        fc.array(takeArb(2 * DAY), { minLength: 1, maxLength: 60 }),
        fc.integer({ min: 1, max: 4 }),
        (rule, takes, cost) => {
          const { stored } = run(rule, takes);
          const last = Math.max(...takes.map((t) => t.now));
          const d = decideTake(stored, last, cost, rule);
          if (d.ok) return;
          if (cost > rule.max) {
            expect(d.retryAt).toBeNull();
            return;
          }
          const retryAt = d.retryAt as number;
          expect(retryAt).toBeGreaterThan(last);
          expect(decideTake(stored, retryAt, cost, rule).ok).toBe(true);
          expect(decideTake(stored, retryAt - 1, cost, rule).ok).toBe(false);
        },
      ),
      { numRuns: 2_000 },
    );
  });

  it('lets exactly max in when concurrent takes all carry one clock, whatever the order', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 0, max: 40 }),
        fc.integer({ min: 0, max: 50 }),
        (max, n, skew) => {
          const rule = { max, windowMs: DAY };
          // A skew of a few milliseconds between servers, in some order.
          const takes = Array.from({ length: n }, (_, i) => ({
            now: 1_000_000 + ((i * 7919) % (skew + 1)),
            cost: 1,
          }));
          expect(run(rule, takes).accepted.length).toBe(Math.min(n, max));
        },
      ),
    );
  });

  test('a stamp exactly a window old has left it', () => {
    const rule = { max: 1, windowMs: DAY };
    expect(decideTake([0], DAY - 1, 1, rule)).toMatchObject({ ok: false, retryAt: DAY });
    expect(decideTake([0], DAY, 1, rule)).toMatchObject({ ok: true, stamps: [DAY] });
  });

  test('a cost of zero always passes and counts nothing', () => {
    const d = decideTake([5, 6], 10, 0, { max: 2, windowMs: 100 });
    expect(d).toMatchObject({ ok: true, stamps: [5, 6] });
  });

  test('a cost above max never fits', () => {
    expect(decideTake([], 10, 3, { max: 2, windowMs: 100 })).toMatchObject({
      ok: false,
      retryAt: null,
    });
  });

  test('a cost that is not a whole number is a bug', () => {
    expect(() => decideTake([], 10, 1.5, { max: 2, windowMs: 100 })).toThrow();
    expect(() => decideTake([], 10, -1, { max: 2, windowMs: 100 })).toThrow();
  });

  test('a refusal waits for as many as the cost needs to age out', () => {
    const rule = { max: 3, windowMs: 100 };
    const d = decideTake([10, 20, 30], 50, 2, rule);
    expect(d).toMatchObject({ ok: false, retryAt: 120 });
  });
});

describe('the settings block', () => {
  test("the founder's eight numbers", () => {
    expect(LIMITS.baseChange).toEqual({ max: 10, windowMs: DAY });
    expect(LIMITS.addressSuggest).toEqual({ max: 100, windowMs: DAY });
    expect(LIMITS.weatherMiss).toEqual({ max: 200, windowMs: DAY });
    expect(LIMITS.report).toEqual({ max: 20, windowMs: DAY });
    // Sixty photos, each two uploads.
    expect(LIMITS.photoUpload).toEqual({ max: 120, windowMs: HOUR });
    expect(LIMITS.comment).toEqual({ max: 30, windowMs: HOUR });
    expect(LIMITS.flag).toEqual({ max: 20, windowMs: DAY });
    expect(LIMITS.dataExport).toEqual({ max: 1, windowMs: DAY });
    expect(CEILINGS).toEqual({ ors: 450, geoapify: 2_500, 'open-meteo': 7_000 });
  });

  test('every limit stays far under the 8,192-item array cap', () => {
    for (const action of LIMIT_ACTIONS) expect(LIMITS[action].max).toBeLessThan(1_000);
  });

  test('the action list is the block, in order', () => {
    expect([...LIMIT_ACTIONS]).toEqual(Object.keys(LIMITS));
  });

  test('isLimitAction knows the block and nothing else', () => {
    expect(isLimitAction('report')).toBe(true);
    expect(isLimitAction('toString')).toBe(false);
    expect(isLimitAction('nope')).toBe(false);
  });

  test('a ceiling is reached at its number', () => {
    expect(ceilingReached('ors', 449)).toBe(false);
    expect(ceilingReached('ors', 450)).toBe(true);
    expect(nextUtcDayMs(DAY + 5)).toBe(2 * DAY);
    expect(nextUtcDayMs(DAY)).toBe(2 * DAY);
  });
});

describe('the words', () => {
  it('never promise sooner than true', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 * DAY }), (ms) => {
        const words = waitWords(1_000 + ms, 1_000);
        const n = Number(/(\d+)/.exec(words)?.[1] ?? 1);
        const unit = words.includes('hour') ? HOUR : MINUTE;
        expect(n * unit).toBeGreaterThanOrEqual(ms);
      }),
      { numRuns: 3_000 },
    );
  });

  test('read as a person would say them', () => {
    expect(waitWords(30_000, 0)).toBe('in a minute');
    expect(waitWords(7 * MINUTE, 0)).toBe('in about 7 minutes');
    expect(waitWords(23 * MINUTE, 0)).toBe('in about 25 minutes');
    expect(waitWords(58 * MINUTE, 0)).toBe('in about an hour');
    expect(waitWords(HOUR, 0)).toBe('in about an hour');
    expect(waitWords(5 * HOUR - 1, 0)).toBe('in about 5 hours');
  });

  test('every action and ceiling has a refusal, coded for the clients', () => {
    for (const action of LIMIT_ACTIONS) {
      const r = limitRefusal(action, 2 * HOUR, 0);
      expect(isLimitRefusal(r)).toBe(true);
      expect(r.message).toMatch(/in about 2 hours\.$/);
      expect(r.message).not.toMatch(/safe|skateable|good to go/i);
    }
    for (const provider of CEILING_PROVIDERS) {
      const r = ceilingRefusal(provider, DAY + 20 * HOUR);
      expect(isLimitRefusal(r)).toBe(true);
      expect(r.retryAt).toBe(2 * DAY);
      expect(r.message).toMatch(/in about 4 hours/);
    }
    expect(limitRefusal('report', null, 0).message).toMatch(/smaller posts/);
    // A resend counts toward the group-reply limit too, so its line speaks of codes.
    expect(limitRefusal('groupReplyBegin', 2 * HOUR, 0).message).toBe(
      "That's a lot of codes for one day. You can send another in about 2 hours.",
    );
    // A hazard that couldn't be moved is still on the map, where it was.
    expect(limitRefusal('hazardReshape', 2 * HOUR, 0).message).toMatch(/on the map as they were/);
    expect(limitRefusal('cameraOpen', HOUR, 0).message).toMatch(/opened a lot of cameras/);
    expect(limitRefusal('cameraEarlier', HOUR, 0).message).toMatch(/looked back through a lot/);
    expect(limitRefusal('flag', null, 0).message).toMatch(/more than a day allows/);
    expect(isLimitRefusal('rate_limited')).toBe(false);
    expect(isLimitRefusal({ code: 'rate_limited' })).toBe(false);
  });
});

describe('limitRefusalIn', () => {
  class ConvexError extends Error {
    override name = 'ConvexError';
    constructor(readonly data: unknown) {
      super('wire');
    }
  }
  test('finds a refusal in a ConvexError, and only there', () => {
    const r = limitRefusal('comment', HOUR, 0);
    expect(limitRefusalIn(new ConvexError(r))).toEqual(r);
    expect(limitRefusalIn(new ConvexError('Not authenticated'))).toBeNull();
    expect(limitRefusalIn(new ConvexError({ code: 'other', message: 'x' }))).toBeNull();
    expect(limitRefusalIn(new Error('plain'))).toBeNull();
    expect(limitRefusalIn(r)).toBeNull();
  });
});

describe('the day’s isochrones (D514)', () => {
  const asker = fc.constantFrom<IsochroneAsker>('person', 'retry', 'dailyRetry');
  /** One day of asks, in any order: what each kind got. */
  function day(asks: readonly IsochroneAsker[]) {
    const spent = { asked: 0, byDailyRetry: 0, refused: false };
    const got = { person: 0, retry: 0, dailyRetry: 0 };
    for (const who of asks) {
      if (isochroneRefusal(who, spent) !== null) continue;
      spent.asked++;
      if (who === 'dailyRetry') spent.byDailyRetry++;
      got[who]++;
    }
    return { spent, got };
  }
  /** Runs of one kind after another, long enough to spend a day. */
  const asks = fc
    .array(fc.tuple(asker, fc.integer({ min: 1, max: 600 })), { maxLength: 12 })
    .map((runs) => runs.flatMap(([who, n]) => Array.from({ length: n }, () => who)));

  test('never more than the ceiling in a day, whatever the mix', () => {
    fc.assert(
      fc.property(asks, (mix) => {
        expect(day(mix).spent.asked).toBeLessThanOrEqual(ISOCHRONES.perDay);
      }),
    );
  });

  test('what’s kept for the daily retry and for people is there, whatever went before', () => {
    fc.assert(
      fc.property(asks, (before) => {
        const all = (who: IsochroneAsker) => Array.from({ length: 1_000 }, () => who);
        expect(day([...before, ...all('dailyRetry')]).got.dailyRetry).toBeGreaterThanOrEqual(
          ISOCHRONES.keptForDailyRetry,
        );
        expect(day([...before, ...all('person')]).got.person).toBeGreaterThanOrEqual(
          ISOCHRONES.keptForPeople,
        );
      }),
    );
  });

  test('a count already past the ceiling lets nobody through', () => {
    for (const who of ['person', 'retry', 'dailyRetry'] as const) {
      expect(isochroneRefusal(who, { asked: 1_200, byDailyRetry: 0, refused: false })).toBe(
        'dayLine',
      );
    }
  });

  test('the service’s own refusal holds the retries, and lets a person try', () => {
    const spent = { asked: 3, byDailyRetry: 0, refused: true };
    expect(isochroneRefusal('retry', spent)).toBe('quotaSpent');
    expect(isochroneRefusal('dailyRetry', spent)).toBe('quotaSpent');
    expect(isochroneRefusal('person', spent)).toBeNull();
  });

  test('the numbers fit the plan and each other', () => {
    const i = ISOCHRONES;
    expect(i.perDay).toBe(450);
    expect(i.keptForDailyRetry + i.keptForPeople).toBeLessThan(i.perDay);
    // Both paces at once stay under the twenty a minute, with room for people.
    expect(60_000 / i.dailyRetryGapMs + 60_000 / i.recoveryGapMs).toBeLessThan(20);
    // The quick retries are over before the daily one takes a failure for lost.
    expect(i.retryWaitsMs[1] * (1 + i.retryJitter)).toBeLessThan(i.lostAfterMs);
    expect(i.timeoutMs).toBeLessThan(i.checkAfterMs);
  });
});
