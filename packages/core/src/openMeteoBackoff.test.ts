import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  BACKOFF_BASE_MS,
  BACKOFF_MAX_MS,
  backoffMs,
  PACER_START,
  type PacerSignal,
  type PacerState,
  pacerStep,
  RATE_LIMIT_STREAK_STOP,
  RETRY_AFTER_MAX_MS,
  WAIT_BUDGET_MS,
} from './openMeteoBackoff';

const ok: PacerSignal = { status: 200, retryAfterMs: null, scope: null, proxyRefused: false };
const tooMany = (over: Partial<PacerSignal> = {}): PacerSignal => ({
  status: 429,
  retryAfterMs: null,
  scope: null,
  proxyRefused: false,
  ...over,
});

const signal = fc.record<PacerSignal>({
  status: fc.oneof(
    fc.constant(429),
    fc.constant(429),
    fc.integer({ min: 100, max: 599 }),
    fc.constant(null),
  ),
  retryAfterMs: fc.option(fc.oneof(fc.integer({ min: 0, max: 120_000 }), fc.constant(Number.NaN)), {
    nil: null,
  }),
  scope: fc.constantFrom(null, null, 'minutely', 'hourly', 'daily', 'monthly'),
  proxyRefused: fc.integer({ min: 0, max: 9 }).map((n) => n === 0),
});

/** Run a sequence of answers through the pacer; the waits it asked for and where it stopped. */
function run(signals: PacerSignal[], randoms: number[]) {
  let state: PacerState = PACER_START;
  const waits: number[] = [];
  for (const [i, s] of signals.entries()) {
    const step = pacerStep(state, s, randoms[i % randoms.length] ?? 0);
    state = step.state;
    if (step.stop) return { waits, stoppedAt: i, state };
    waits.push(step.waitMs);
  }
  return { waits, stoppedAt: -1, state };
}

describe('pacerStep', () => {
  test('a success never waits and never stops, and clears the streak', () => {
    const step = pacerStep({ streak: 2, waitedMs: 5_000 }, ok, 0.5);
    expect(step).toEqual({ stop: false, waitMs: 0, state: { streak: 0, waitedMs: 5_000 } });
    // A thrown request (no status) is not a 429 either.
    expect(pacerStep(PACER_START, { ...ok, status: null }, 0.5)).toMatchObject({
      stop: false,
      waitMs: 0,
    });
    expect(pacerStep(PACER_START, { ...ok, status: 503 }, 0.5)).toMatchObject({
      stop: false,
      waitMs: 0,
    });
  });

  test('the proxy turning a request away stops at once', () => {
    expect(pacerStep(PACER_START, { ...ok, status: 401, proxyRefused: true }, 0).stop).toBe(true);
  });

  test('an hourly, daily or monthly limit stops at once; so does a long Retry-After', () => {
    for (const scope of ['hourly', 'daily', 'monthly'] as const) {
      expect(pacerStep(PACER_START, tooMany({ scope }), 0).stop).toBe(true);
    }
    expect(pacerStep(PACER_START, tooMany({ retryAfterMs: RETRY_AFTER_MAX_MS + 1 }), 0).stop).toBe(
      true,
    );
    expect(pacerStep(PACER_START, tooMany({ retryAfterMs: RETRY_AFTER_MAX_MS }), 0)).toEqual({
      stop: false,
      waitMs: RETRY_AFTER_MAX_MS,
      state: { streak: 1, waitedMs: RETRY_AFTER_MAX_MS },
    });
  });

  test('the minutely limit waits Retry-After exactly, else a jittered doubling backoff', () => {
    expect(
      pacerStep(PACER_START, tooMany({ scope: 'minutely', retryAfterMs: 7_000 }), 0.9),
    ).toMatchObject({
      stop: false,
      waitMs: 7_000,
    });
    expect(pacerStep(PACER_START, tooMany({ retryAfterMs: Number.NaN }), 0)).toMatchObject({
      waitMs: BACKOFF_BASE_MS / 2,
    });
    expect(pacerStep(PACER_START, tooMany(), 0)).toMatchObject({ waitMs: BACKOFF_BASE_MS / 2 });
    expect(pacerStep({ streak: 1, waitedMs: 0 }, tooMany(), 1)).toMatchObject({
      waitMs: BACKOFF_BASE_MS * 2,
    });
  });

  test(`${RATE_LIMIT_STREAK_STOP} 429s in a row stop the run`, () => {
    const out = run([tooMany(), tooMany(), tooMany(), tooMany()], [0.5]);
    expect(out.stoppedAt).toBe(RATE_LIMIT_STREAK_STOP - 1);
    // …but a success between them resets the count.
    expect(run([tooMany(), tooMany(), ok, tooMany(), tooMany(), ok], [0.5]).stoppedAt).toBe(-1);
  });

  test('a wait that would pass the run’s budget stops it instead', () => {
    const near = { streak: 0, waitedMs: WAIT_BUDGET_MS - 1_000 };
    expect(pacerStep(near, tooMany({ retryAfterMs: 1_000 }), 0).stop).toBe(false);
    expect(pacerStep(near, tooMany({ retryAfterMs: 1_001 }), 0).stop).toBe(true);
  });

  test('property: waits are bounded, total under budget, and any 429 streak stops in time', () => {
    fc.assert(
      fc.property(
        fc.array(signal, { maxLength: 60 }),
        fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 1, maxLength: 10 }),
        (signals, randoms) => {
          const { waits, stoppedAt } = run(signals, randoms);
          for (const w of waits) {
            expect(w).toBeGreaterThanOrEqual(0);
            expect(w).toBeLessThanOrEqual(RETRY_AFTER_MAX_MS);
          }
          expect(waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(WAIT_BUDGET_MS);
          // Never more than STOP-1 consecutive 429s answered without stopping.
          let streak = 0;
          const end = stoppedAt === -1 ? signals.length : stoppedAt;
          for (const s of signals.slice(0, end)) {
            streak = s.status === 429 ? streak + 1 : 0;
            expect(streak).toBeLessThan(RATE_LIMIT_STREAK_STOP);
            expect(s.proxyRefused).toBe(false);
            if (s.status === 429) expect(['hourly', 'daily', 'monthly']).not.toContain(s.scope);
          }
        },
      ),
      { numRuns: 1_000 },
    );
  });

  test('property: a run with no 429 and no proxy refusal never waits and never stops', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record<PacerSignal>({
            status: fc.oneof(
              fc.integer({ min: 100, max: 428 }),
              fc.integer({ min: 430, max: 599 }),
              fc.constant(null),
            ),
            retryAfterMs: fc.option(fc.nat(), { nil: null }),
            scope: fc.constantFrom(null, 'hourly', 'daily'),
            proxyRefused: fc.constant(false),
          }),
          { maxLength: 50 },
        ),
        (signals) => {
          const out = run(signals, [0.5]);
          expect(out.stoppedAt).toBe(-1);
          expect(out.waits.every((w) => w === 0)).toBe(true);
        },
      ),
    );
  });
});

describe('backoffMs', () => {
  test('property: within the upper half of a doubling base, capped', () => {
    fc.assert(
      fc.property(fc.integer({ min: -5, max: 100 }), fc.double({ noNaN: false }), (streak, r) => {
        const base = Math.min(
          BACKOFF_MAX_MS,
          BACKOFF_BASE_MS * 2 ** Math.max(0, Math.min(30, streak - 1)),
        );
        const w = backoffMs(streak, r);
        expect(w).toBeGreaterThanOrEqual(Math.round(base / 2));
        expect(w).toBeLessThanOrEqual(base);
      }),
    );
  });
});
