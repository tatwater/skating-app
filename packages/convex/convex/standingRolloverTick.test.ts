/**
 * **The standing rollover's daily tick** (B01-8h-2, provisional D424, D429): its gate is core's
 * `standingWindow` (1–14 July UTC, the page's own rule, boundary milliseconds included), and it is a
 * run only when it starts the walk — `worked`, a line that sends the reader to the walk's record on
 * Corpus — and quiet on every other tick.
 */

import { STANDING_STALE_MS } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import schema from './schema';
import { ROLLOVER_STALE_MS, rolloverCampaignId } from './standing';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const SEASON = 2029;
const DAY = 86_400_000;

afterEach(() => {
  vi.useRealTimers();
});

const tick = (t: T) => t.mutation(internal.standing.maybeRunStandingRollover, {});

/** The walks the tick scheduled (never run here). */
const scheduledWalks = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query('_scheduled_functions').collect()).filter((s) =>
      s.name.includes('runStandingRollover'),
    ),
  );

/** A July pass already on record for the season, in the given state. */
async function priorRun(
  t: T,
  status: 'running' | 'succeeded' | 'failed',
  startedAt: number,
): Promise<void> {
  await t.run((ctx) =>
    ctx.db.insert('importRuns', {
      kind: 'standing_rollover',
      label: `standing rollover into ${SEASON}`,
      campaignId: rolloverCampaignId(SEASON, true),
      deployment: 'test',
      isProd: false,
      status,
      startedAt,
      progressAt: startedAt,
      ...(status === 'running' ? {} : { finishedAt: startedAt + 1 }),
      counts: [],
      stages: [],
      failures: [],
      failuresTotal: 0,
    }),
  );
}

const STARTED = {
  ran: true,
  season: SEASON,
  cronReport: {
    worked: true,
    detail: `Started the July pass into '29/'30 · its run is on Corpus`,
    counts: { started: 1 },
  },
};

describe('the window, to the millisecond (one rule with the page)', () => {
  test.each([
    ['30 June 23:59:59.999', Date.UTC(SEASON, 5, 30, 23, 59, 59, 999), false],
    ['1 July 00:00', Date.UTC(SEASON, 6, 1), true],
    ['14 July 23:59', Date.UTC(SEASON, 6, 14, 23, 59), true],
    ['15 July 00:00', Date.UTC(SEASON, 6, 15), false],
  ])('%s', async (_, now, starts) => {
    vi.useFakeTimers({ now });
    const t = harness();
    const result = await tick(t);
    if (starts) {
      expect(result).toEqual(STARTED);
      const walks = await scheduledWalks(t);
      expect(walks.map((w) => w.args[0])).toEqual([{ season: SEASON, apply: true }]);
    } else {
      // Quiet: no report, so the cron records no run; nothing scheduled.
      expect(result).toEqual({ ran: false });
      expect(await scheduledWalks(t)).toEqual([]);
    }
  });
});

describe('a run only when it starts the walk (provisional D429)', () => {
  const IN_WINDOW = Date.UTC(SEASON, 6, 3, 3, 5);

  test('quiet after this season’s pass succeeded', async () => {
    vi.useFakeTimers({ now: IN_WINDOW });
    const t = harness();
    await priorRun(t, 'succeeded', IN_WINDOW - DAY);
    expect(await tick(t)).toEqual({ ran: false, season: SEASON });
    expect(await scheduledWalks(t)).toEqual([]);
  });

  test('quiet while a walk is running inside the stale rule; started again once past it', async () => {
    vi.useFakeTimers({ now: IN_WINDOW });
    const t = harness();
    await priorRun(t, 'running', IN_WINDOW - ROLLOVER_STALE_MS + 1);
    expect(await tick(t)).toEqual({ ran: false, season: SEASON });
    vi.setSystemTime(IN_WINDOW + 1);
    expect(await tick(t)).toEqual({
      ran: true,
      season: SEASON,
      cronReport: {
        worked: true,
        detail: `Started the July pass into '29/'30 again, since the last try stopped answering · its run is on Corpus`,
        counts: { started: 1 },
      },
    });
  });

  test('a failed walk is started again inside the window, and says so', async () => {
    vi.useFakeTimers({ now: IN_WINDOW });
    const t = harness();
    await priorRun(t, 'failed', IN_WINDOW - DAY);
    expect(await tick(t)).toEqual({
      ran: true,
      season: SEASON,
      cronReport: {
        worked: true,
        detail: `Started the July pass into '29/'30 again, since the last try failed · its run is on Corpus`,
        counts: { started: 1 },
      },
    });
  });

  test('a failed walk after the window stays failed until next July', async () => {
    vi.useFakeTimers({ now: Date.UTC(SEASON, 6, 15, 3, 5) });
    const t = harness();
    await priorRun(t, 'failed', Date.UTC(SEASON, 6, 14, 3, 5));
    expect(await tick(t)).toEqual({ ran: false });
  });

  test('the stale rule is core’s, the one the page and the presses read', () => {
    expect(ROLLOVER_STALE_MS).toBe(STANDING_STALE_MS);
    expect(ROLLOVER_STALE_MS).toBe(6 * 60 * 60 * 1000);
  });
});
