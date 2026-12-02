/**
 * **Dead chains closed by the daily sweep** (Ma93): `cronRuns.closeStoppedChains`, inside *prune cron
 * records*' own tick, closes each chained job's open run that has stopped `killed`, as the job's next
 * `openRun` would, so a weekly job's runs list says *cut off* the next morning. Bounded: an indexed
 * `by_job_started` take per chained job (the harness counts the ranges and documents).
 *
 * Mutation-checked: the sweep's `=== 'stopped'` widened to any open chain (*a quiet or running chain
 * is left alone*); the schedule dropped from `prune` (*prune's own tick schedules the sweep*); the registry flag
 * dropped from one entry (*the registry flags exactly the five chains*); `openRun`'s flag check
 * dropped (*openRun refuses a job the registry doesn't flag*).
 */

import { CRON_KILLED_AFTER_MS } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { ROLLOVER_JOB } from './corpusPasses';
import { chainedCronJobs } from './cronJobs';
import { closeStoppedChains, OPEN_RUN_LOOKBACK } from './cronRuns';
import { WEATHER_CHAINED } from './machineryWeather';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const MINUTE = 60_000;
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const APPEND = 'append daily weather archive';
const WALK = 'reconcile weather cell registry';

const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

/** A chained run whose last step ended `quietMs` ago (`open` branches still running). */
async function seedChain(
  t: T,
  job: string,
  quietMs: number,
  over: Partial<Doc<'cronRuns'>> = {},
): Promise<Id<'cronRuns'>> {
  const startedAt = NOW - quietMs - 20 * MINUTE;
  return await t.run((ctx) =>
    ctx.db.insert('cronRuns', {
      job,
      startedAt,
      finishedAt: startedAt,
      outcome: 'ok',
      trigger: 'cron',
      chain: { open: 1, steps: 7, progressAt: NOW - quietMs, lines: 0 },
      keepUntil: NOW + 30 * DAY,
      ...over,
    }),
  );
}

const runOf = (t: T, id: Id<'cronRuns'>) => t.run((ctx) => ctx.db.get(id));
const linesOf = (t: T, id: Id<'cronRuns'>) =>
  t.run((ctx) =>
    ctx.db
      .query('runEvents')
      .withIndex('by_cron_run_seq', (q) => q.eq('cronRunId', id))
      .collect(),
  );
const sweep = (t: T) => t.run((ctx) => closeStoppedChains(ctx, Date.now()));

describe('the registry flags every chain', () => {
  test('the registry flags exactly the five chains: the weather four and the rollover', () => {
    expect(new Set(chainedCronJobs())).toEqual(new Set([...WEATHER_CHAINED, ROLLOVER_JOB]));
  });

  test('openRun refuses a job the registry doesn’t flag', async () => {
    const t = harness();
    await expect(
      t.mutation(internal.cronRuns.openRun, {
        job: 'roll up operator metrics',
        startedAt: NOW,
        trigger: 'cron',
      }),
    ).rejects.toThrow(/isn't flagged chained/);
    await expect(
      t.mutation(internal.cronRuns.openRun, { job: APPEND, startedAt: NOW, trigger: 'cron' }),
    ).resolves.toHaveProperty('runId');
  });
});

describe('closeStoppedChains', () => {
  test('closes a stopped chain killed, its end its last word, with one line saying so', async () => {
    const t = harness();
    const quietMs = CRON_KILLED_AFTER_MS + MINUTE;
    const id = await seedChain(t, WALK, quietMs);
    expect(await sweep(t)).toBe(1);
    const run = await runOf(t, id);
    expect(run).toMatchObject({
      outcome: 'killed',
      finishedAt: NOW - quietMs,
      error: 'No word after step 7',
      chain: { open: 0, steps: 7, lines: 1 },
    });
    const lines = await linesOf(t, id);
    expect(lines.map((l) => [l.kind, l.text])).toEqual([
      ['fail', 'No word after step 7; closed by the daily check for runs that stopped'],
    ]);
    // A second sweep finds nothing left to close.
    expect(await sweep(t)).toBe(0);
  });

  test('a quiet or running chain is left alone: a batch may still be alive', async () => {
    const t = harness();
    const quiet = await seedChain(t, APPEND, CRON_KILLED_AFTER_MS - MINUTE);
    const running = await seedChain(t, 'repair weather archive gaps', MINUTE);
    expect(await sweep(t)).toBe(0);
    expect((await runOf(t, quiet))?.chain?.open).toBe(1);
    expect((await runOf(t, running))?.chain?.open).toBe(1);
  });

  test('keeps an error the run already had', async () => {
    const t = harness();
    const id = await seedChain(t, APPEND, 2 * DAY, { error: 'step 3 threw' });
    await sweep(t);
    expect(await runOf(t, id)).toMatchObject({ outcome: 'killed', error: 'step 3 threw' });
  });

  test('reads only the newest chains, as openRun does: an older open one is left', async () => {
    const t = harness();
    const old = await seedChain(t, APPEND, 9 * DAY);
    for (let i = 0; i < OPEN_RUN_LOOKBACK; i++) {
      await seedChain(t, APPEND, (8 - i) * DAY, {
        outcome: 'ok',
        chain: { open: 0, steps: 3, progressAt: NOW - (8 - i) * DAY, lines: 0 },
      });
    }
    expect(await sweep(t)).toBe(0);
    expect((await runOf(t, old))?.chain?.open).toBe(1);
  });

  test('looks past rows that aren’t chains (presses skipped as busy) to the newest chains', async () => {
    const t = harness();
    const dead = await seedChain(t, APPEND, 2 * DAY);
    for (let i = 0; i < OPEN_RUN_LOOKBACK + 2; i++) {
      await t.run((ctx) =>
        ctx.db.insert('cronRuns', {
          job: APPEND,
          startedAt: NOW - DAY + i * MINUTE,
          finishedAt: NOW - DAY + i * MINUTE,
          outcome: 'ok',
          trigger: 'manual',
          keepUntil: NOW + 30 * DAY,
        }),
      );
    }
    expect(await sweep(t)).toBe(1);
    expect((await runOf(t, dead))?.outcome).toBe('killed');
  });

  test('every chained job is swept, and no other job’s runs are touched', async () => {
    const t = harness();
    const ids = await Promise.all(chainedCronJobs().map((job) => seedChain(t, job, 3 * DAY)));
    // Not a chained job: an open chain under its name is no run this sweep reads.
    const stray = await seedChain(t, 'roll up operator metrics', 3 * DAY);
    expect(await sweep(t)).toBe(ids.length);
    for (const id of ids) expect((await runOf(t, id))?.outcome).toBe('killed');
    expect((await runOf(t, stray))?.chain?.open).toBe(1);
  });
});

describe('scheduled by prune cron records', () => {
  test('prune’s own tick schedules the sweep in its own transaction; a continuation pass doesn’t', async () => {
    const t = harness();
    const id = await seedChain(t, WALK, 3 * DAY);
    await t.mutation(internal.cronRunJobs.prune, { table: 'cronRuns' });
    const scheduled = () => t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    expect((await scheduled()).some((f) => f.name.includes('sweepStoppedChains'))).toBe(false);
    await t.mutation(internal.cronRunJobs.prune, {});
    expect((await scheduled()).filter((f) => f.name.includes('sweepStoppedChains'))).toHaveLength(
      1,
    );
    expect((await runOf(t, id))?.chain?.open).toBe(1);
    expect(await t.mutation(internal.cronRuns.sweepStoppedChains, {})).toBe(1);
    expect((await runOf(t, id))?.outcome).toBe('killed');
  });
});
