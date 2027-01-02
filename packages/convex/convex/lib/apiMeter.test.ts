/**
 * The Cost Ledger's meter helpers (B01-8f): `recordUsage`'s add and set, `meterFly` at a flush (the day
 * it lands on, rounding, nothing for nothing, never throwing), and `meterResend` through the real send
 * path — counted once per email Resend accepted, never for one that didn't leave or wasn't taken, and a
 * meter failure never failing the send.
 */

import { getFunctionName } from 'convex/server';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from '../_generated/api';
import type { MutationCtx } from '../_generated/server';
import schema from '../schema';
import {
  FLY_PROVIDER,
  type MeterCtx,
  meterFly,
  meterResend,
  R2_PROVIDER,
  RESEND_PROVIDER,
  recordUsage,
  USAGE_NOT_WHOLE,
} from './apiMeter';
import { sendEmailOutcome } from './resend';

const modules = import.meta.glob('../**/*.*s');
const DAY = 86_400_000;
const D0 = Date.UTC(2026, 10, 20);

const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

async function rows(t: T, provider: string) {
  return t.run(async (ctx) =>
    (
      await ctx.db
        .query('externalApiCalls')
        .withIndex('by_provider_day', (q) => q.eq('provider', provider))
        .collect()
    ).map(({ dayMs, calls, quantity, weightedCalls, backfilled }) => ({
      dayMs,
      calls,
      quantity,
      weightedCalls,
      backfilled,
    })),
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('recordUsage', () => {
  test("'add' sums into the UTC day's row; calls count the records", async () => {
    const t = convexTest(schema, modules);
    await t.run((ctx) =>
      recordUsage(ctx, FLY_PROVIDER, { quantity: 1_000, mode: 'add', nowMs: D0 + 5 }),
    );
    await t.run((ctx) =>
      recordUsage(ctx, FLY_PROVIDER, { quantity: 250, mode: 'add', nowMs: D0 + DAY - 1 }),
    );
    expect(await rows(t, FLY_PROVIDER)).toEqual([
      { dayMs: D0, calls: 2, quantity: 1_250, weightedCalls: 0, backfilled: undefined },
    ]);
  });

  test("'set' keeps the day's newest reading, never a sum, and drops a late older one", async () => {
    const t = convexTest(schema, modules);
    await t.run((ctx) =>
      recordUsage(ctx, R2_PROVIDER, { quantity: 900, mode: 'set', nowMs: D0 + 10 }),
    );
    await t.run((ctx) =>
      recordUsage(ctx, R2_PROVIDER, { quantity: 700, mode: 'set', nowMs: D0 + 20 }),
    );
    // Older than the kept reading: stale, dropped whole (calls unchanged too).
    await t.run((ctx) =>
      recordUsage(ctx, R2_PROVIDER, { quantity: 5, mode: 'set', nowMs: D0 + 15 }),
    );
    await t.run((ctx) =>
      recordUsage(ctx, R2_PROVIDER, { quantity: 800, mode: 'set', nowMs: D0 + DAY + 1 }),
    );
    expect(await rows(t, R2_PROVIDER)).toEqual([
      { dayMs: D0, calls: 2, quantity: 700, weightedCalls: 0, backfilled: undefined },
      { dayMs: D0 + DAY, calls: 1, quantity: 800, weightedCalls: 0, backfilled: undefined },
    ]);
  });

  test.each([-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 2])(
    'refuses %s (a quantity is whole base units) and writes nothing',
    async (quantity) => {
      const t = convexTest(schema, modules);
      await expect(
        t.run((ctx) => recordUsage(ctx, FLY_PROVIDER, { quantity, mode: 'add', nowMs: D0 })),
      ).rejects.toThrow(USAGE_NOT_WHOLE);
      expect(await rows(t, FLY_PROVIDER)).toEqual([]);
    },
  );

  test('an add that would pass the safe range is refused, the row unchanged', async () => {
    const t = convexTest(schema, modules);
    await t.run((ctx) =>
      recordUsage(ctx, FLY_PROVIDER, {
        quantity: Number.MAX_SAFE_INTEGER,
        mode: 'add',
        nowMs: D0,
      }),
    );
    await expect(
      t.run((ctx) => recordUsage(ctx, FLY_PROVIDER, { quantity: 2, mode: 'add', nowMs: D0 })),
    ).rejects.toThrow(USAGE_NOT_WHOLE);
    expect((await rows(t, FLY_PROVIDER))[0]?.quantity).toBe(Number.MAX_SAFE_INTEGER);
  });
});

describe('meterFly (the pump flush)', () => {
  test('adds the rounded settled ms to the flush day; a Machine that ran across midnight lands on the day it settled', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t = convexTest(schema, modules);
    // A Machine started 23:50 and settled 00:20 the next day: its 30 minutes are the settle day's.
    vi.setSystemTime(D0 + DAY - 60_000);
    await t.run((ctx) => meterFly(ctx, 1_000.6));
    vi.setSystemTime(D0 + DAY + 20 * 60_000);
    await t.run((ctx) => meterFly(ctx, 30 * 60_000 + 0.4));
    expect(await rows(t, FLY_PROVIDER)).toEqual([
      { dayMs: D0, calls: 1, quantity: 1_001, weightedCalls: 0, backfilled: undefined },
      { dayMs: D0 + DAY, calls: 1, quantity: 30 * 60_000, weightedCalls: 0, backfilled: undefined },
    ]);
  });

  test.each([0, -5, 0.4, Number.NaN])('records nothing for %s ms', async (ms) => {
    const t = convexTest(schema, modules);
    await t.run((ctx) => meterFly(ctx, ms));
    expect(await rows(t, FLY_PROVIDER)).toEqual([]);
  });

  test('never throws: a failing write is a warned gap, not a failed flush', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const broken = {
      db: {
        query: () => {
          throw new Error('db down');
        },
      },
    } as unknown as MutationCtx;
    await expect(meterFly(broken, 5_000)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('meterResend', () => {
  test('runs recordResendSend once, and swallows its failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const runMutation = vi.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('x'));
    const ctx = { runMutation } as unknown as MeterCtx;
    await meterResend(ctx);
    await expect(meterResend(ctx)).resolves.toBeUndefined();
    expect(runMutation).toHaveBeenCalledTimes(2);
    expect(getFunctionName(runMutation.mock.calls[0]?.[0])).toBe(
      getFunctionName(internal.ledgerMeters.recordResendSend),
    );
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('the Resend meter through the real send path', () => {
  const mail = { to: 'a@example.test', subject: 's', html: '<p>s</p>', text: 's', context: 'test' };

  function reply(status: number): Response {
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: String(status),
      headers: { get: () => null },
    } as unknown as Response;
  }

  /** The meter's context backed by the test deployment, so a count is a real row. */
  const meterOf = (t: T): MeterCtx => ({ runMutation: t.mutation }) as unknown as MeterCtx;

  const NOON = D0 + DAY / 2;

  beforeEach(() => {
    // The meter counts by UTC day, so the clock is held: on the real one a run that crosses midnight
    // UTC counts its sends on two days.
    vi.useFakeTimers({ toFake: ['Date'], now: NOON });
    vi.stubEnv('RESEND_API_KEY', 're_test');
    vi.stubEnv('RESEND_FROM_EMAIL', 'Gli <updates@example.test>');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  test('an accepted send counts one; refused, failed and unconfigured sends count none', async () => {
    const t = convexTest(schema, modules);
    const meter = meterOf(t);
    for (const status of [200, 202]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(status)));
      expect((await sendEmailOutcome({ ...mail, meter })).kind).toBe('accepted');
    }
    for (const status of [400, 403, 409, 422, 500, 503]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(status)));
      expect((await sendEmailOutcome({ ...mail, meter })).kind).not.toBe('accepted');
    }
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('dropped')));
    expect((await sendEmailOutcome({ ...mail, meter })).kind).toBe('unknown');
    // No key ⇒ no request ⇒ no count.
    vi.stubEnv('RESEND_API_KEY', '');
    const never = vi.fn();
    vi.stubGlobal('fetch', never);
    expect(await sendEmailOutcome({ ...mail, meter })).toEqual({
      kind: 'rejected',
      code: 'unconfigured',
    });
    expect(never).not.toHaveBeenCalled();

    const counted = await rows(t, RESEND_PROVIDER);
    expect(counted.map((r) => [r.dayMs, r.calls])).toEqual([[D0, 2]]);
  });

  test('sends either side of midnight UTC each count once, on the day Resend took them', async () => {
    const t = convexTest(schema, modules);
    const meter = meterOf(t);
    const accept = () => vi.fn().mockResolvedValue(reply(200));
    for (const at of [D0 + DAY - 2, D0 + DAY - 1, D0 + DAY]) {
      vi.setSystemTime(at);
      vi.stubGlobal('fetch', accept());
      await sendEmailOutcome({ ...mail, meter });
    }
    // Asked just before midnight, accepted just after: the day it was accepted.
    vi.setSystemTime(D0 + 2 * DAY - 1);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        vi.setSystemTime(D0 + 2 * DAY);
        return reply(200);
      }),
    );
    await sendEmailOutcome({ ...mail, meter });
    expect((await rows(t, RESEND_PROVIDER)).map((r) => [r.dayMs, r.calls])).toEqual([
      [D0, 2],
      [D0 + DAY, 1],
      [D0 + 2 * DAY, 1],
    ]);
  });

  test('a 429 retried until it lands counts once, not per attempt', async () => {
    vi.useFakeTimers({ now: NOON });
    const t = convexTest(schema, modules);
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(reply(429))
        .mockResolvedValueOnce(reply(429))
        .mockResolvedValueOnce(reply(200)),
    );
    const pending = sendEmailOutcome({ ...mail, meter: meterOf(t) });
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await pending).kind).toBe('accepted');
    vi.useRealTimers();
    expect((await rows(t, RESEND_PROVIDER))[0]?.calls).toBe(1);
  });

  test('a meter that fails never fails the send', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(200)));
    const meter = {
      runMutation: vi.fn().mockRejectedValue(new Error('meter down')),
    } as unknown as MeterCtx;
    expect(await sendEmailOutcome({ ...mail, meter })).toEqual({ kind: 'accepted' });
  });
});
