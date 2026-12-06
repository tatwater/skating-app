/**
 * **The standing rollover's daily tick** (B01-8h-2, D412, D417–D419): its gate is core's
 * `standingWindow` (1–14 July UTC, the page's own rule, boundary milliseconds included), and it is a
 * run only when it starts the walk — `worked`, a line that sends the reader to the walk's record on
 * Corpus — and quiet on every other tick. A walk is judged dead by its last beat, never its start, and
 * a dead row is closed before anything starts beside it.
 */

import { STANDING_STALE_MS } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import schema from './schema';
import { DEAD_WALK_ERRORS, ROLLOVER_STALE_MS, rolloverCampaignId } from './standing';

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

/** A July pass (or, `dry`, a dry run into the season) on record, in the given state. */
async function priorRun(
  t: T,
  status: 'running' | 'succeeded' | 'failed',
  startedAt: number,
  { progressAt = startedAt, dry = false, season = SEASON } = {},
) {
  return await t.run((ctx) =>
    ctx.db.insert('importRuns', {
      kind: 'standing_rollover',
      label: `standing rollover into ${season}`,
      campaignId: rolloverCampaignId(season, !dry),
      deployment: 'test',
      isProd: false,
      status,
      startedAt,
      progressAt,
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
      // The check opened the run in its own transaction and handed it on: a first try carries nothing.
      const runs = await t.run((ctx) => ctx.db.query('importRuns').collect());
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({
        status: 'running',
        campaignId: rolloverCampaignId(SEASON, true),
      });
      expect(walks.map((w) => w.args[0])).toEqual([
        { season: SEASON, apply: true, runId: runs[0]?._id },
      ]);
    } else {
      // Quiet: no report, so the cron records no run; nothing scheduled.
      expect(result).toEqual({ ran: false });
      expect(await scheduledWalks(t)).toEqual([]);
    }
  });
});

describe('a run only when it starts the walk (D417)', () => {
  const IN_WINDOW = Date.UTC(SEASON, 6, 3, 3, 5);

  test('quiet after this season’s pass succeeded', async () => {
    vi.useFakeTimers({ now: IN_WINDOW });
    const t = harness();
    await priorRun(t, 'succeeded', IN_WINDOW - DAY);
    expect(await tick(t)).toEqual({ ran: false, season: SEASON });
    expect(await scheduledWalks(t)).toEqual([]);
  });

  test('quiet while a walk is running inside the stale rule; started again once past it, the dead row closed', async () => {
    vi.useFakeTimers({ now: IN_WINDOW });
    const t = harness();
    const dead = await priorRun(t, 'running', IN_WINDOW - ROLLOVER_STALE_MS + 1);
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
    // The restart opens its own run and lists again what this July made dormant since the first try.
    const [walk] = await scheduledWalks(t);
    expect(walk?.args[0]).toMatchObject({
      season: SEASON,
      apply: true,
      carrySince: IN_WINDOW - ROLLOVER_STALE_MS + 1,
    });
    // The dead row never stays `running` beside its successor.
    expect(await t.run((ctx) => ctx.db.get(dead))).toMatchObject({
      status: 'failed',
      finishedAt: IN_WINDOW + 1,
      error: DEAD_WALK_ERRORS.restarted,
    });
  });

  test('a long walk still beating is never judged dead by its start (no second walk beside it)', async () => {
    vi.useFakeTimers({ now: IN_WINDOW });
    const t = harness();
    const long = await priorRun(t, 'running', IN_WINDOW - 2 * ROLLOVER_STALE_MS, {
      progressAt: IN_WINDOW - 60_000,
    });
    expect(await tick(t)).toEqual({ ran: false, season: SEASON });
    expect(await scheduledWalks(t)).toEqual([]);
    expect((await t.run((ctx) => ctx.db.get(long)))?.status).toBe('running');
  });

  test('a July walk that stopped answering after the window is closed, quietly, and waits for next July', async () => {
    const after = Date.UTC(SEASON, 6, 16, 3, 5);
    vi.useFakeTimers({ now: after });
    const t = harness();
    const dead = await priorRun(t, 'running', Date.UTC(SEASON, 6, 14, 3, 5), {
      progressAt: after - ROLLOVER_STALE_MS,
    });
    expect(await tick(t)).toEqual({ ran: false });
    expect(await scheduledWalks(t)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.get(dead))).toMatchObject({
      status: 'failed',
      error: DEAD_WALK_ERRORS.afterWindow,
    });
  });

  test('a second check right after the first finds its run and starts nothing beside it', async () => {
    vi.useFakeTimers({ now: IN_WINDOW });
    const t = harness();
    expect(await tick(t)).toMatchObject({ ran: true });
    expect(await tick(t)).toEqual({ ran: false, season: SEASON });
    expect(await scheduledWalks(t)).toHaveLength(1);
  });

  test('a dry run pressed in late June that stopped answering is closed in July too', async () => {
    vi.useFakeTimers({ now: IN_WINDOW });
    const t = harness();
    await priorRun(t, 'succeeded', IN_WINDOW - DAY);
    const dead = await priorRun(t, 'running', Date.UTC(SEASON, 5, 30, 12), {
      dry: true,
      progressAt: Date.UTC(SEASON, 5, 30, 12, 10),
    });
    await tick(t);
    expect(await t.run((ctx) => ctx.db.get(dead))).toMatchObject({
      status: 'failed',
      error: DEAD_WALK_ERRORS.dryRun,
    });
  });

  test('a dry run that stopped answering is closed by any check; one still beating is left alone', async () => {
    const now = Date.UTC(SEASON, 10, 2, 3, 5);
    vi.useFakeTimers({ now });
    const t = harness();
    const dead = await priorRun(t, 'running', now - 2 * DAY, {
      dry: true,
      season: SEASON + 1,
      progressAt: now - ROLLOVER_STALE_MS,
    });
    expect(await tick(t)).toEqual({ ran: false });
    expect(await t.run((ctx) => ctx.db.get(dead))).toMatchObject({
      status: 'failed',
      error: DEAD_WALK_ERRORS.dryRun,
    });
    const live = await priorRun(t, 'running', now - DAY, {
      dry: true,
      season: SEASON + 1,
      progressAt: now - ROLLOVER_STALE_MS + 60_000,
    });
    expect(await tick(t)).toEqual({ ran: false });
    expect((await t.run((ctx) => ctx.db.get(live)))?.status).toBe('running');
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
