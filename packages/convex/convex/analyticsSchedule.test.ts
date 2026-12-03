/**
 * **Analytics' crons in the registry, held to core** (B01-8h-1, provisional D413): the two daily
 * prunes at `ANALYTICS_DAILY_TIMES`, each its own minute among every fixed-time cron (the
 * `retentionSchedule.test.ts` shape); the crons handed their tick's clock (`passesTick`) exactly
 * where the record needs it, each one's validator taking it; and the rollup still one of Health's
 * runnable six.
 */

import {
  ANALYTICS_DAILY_TIMES,
  ANALYTICS_JOBS,
  ANALYTICS_ROLLUP_JOB,
  HEALTH_FAMILY_OF,
  sixHourlyTimes,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import { CRON_JOBS, cronJob, HEALTH_RUNNABLE } from './cronJobs';
import crons from './crons';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

/** Wednesday 2 December 2026, 13:00 UTC: far from every fixed time. */
const T0 = Date.UTC(2026, 11, 2, 13, 0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Every fixed-time cron's minutes of the day (a six-hourly cron's four), and who holds each. */
function takenMinutes(): Map<number, string[]> {
  const minutesOf = (s: (typeof CRON_JOBS)[number]['schedule']): number[] =>
    'daily' in s
      ? [s.daily.hourUTC * 60 + s.daily.minuteUTC]
      : 'weekly' in s
        ? [s.weekly.hourUTC * 60 + s.weekly.minuteUTC]
        : 'sixHourly' in s
          ? sixHourlyTimes(s.sixHourly).map(([h, m]) => h * 60 + m)
          : [];
  const taken = new Map<number, string[]>();
  for (const e of CRON_JOBS) {
    for (const m of minutesOf(e.schedule)) taken.set(m, [...(taken.get(m) ?? []), e.name]);
  }
  return taken;
}

describe('the two daily prunes (provisional D413)', () => {
  test('the registry holds each at its fixed UTC time, and registers it so', () => {
    const registered = (crons as unknown as { crons: Record<string, { schedule: unknown }> }).crons;
    for (const [job, at] of Object.entries(ANALYTICS_DAILY_TIMES)) {
      expect(cronJob(job)?.schedule, job).toEqual({ daily: at });
      expect(registered[job]?.schedule, job).toEqual({ type: 'daily', ...at });
    }
    const daily = CRON_JOBS.filter(
      (e) => (ANALYTICS_JOBS as readonly string[]).includes(e.name) && 'daily' in e.schedule,
    ).map((e) => e.name);
    expect(daily.sort()).toEqual(Object.keys(ANALYTICS_DAILY_TIMES).sort());
  });

  test('none shares its minute with any other fixed-time cron', () => {
    const taken = takenMinutes();
    for (const [job, at] of Object.entries(ANALYTICS_DAILY_TIMES)) {
      expect(taken.get(at.hourUTC * 60 + at.minuteUTC), job).toEqual([job]);
    }
    expect(Object.keys(ANALYTICS_DAILY_TIMES)).toHaveLength(2);
  });

  test('every Analytics cron is in the registry and in the Analytics family', () => {
    for (const job of ANALYTICS_JOBS) {
      expect(cronJob(job), job).not.toBeNull();
      expect(HEALTH_FAMILY_OF[job], job).toBe('analytics');
    }
  });
});

describe('the tick’s clock, handed where the record needs it', () => {
  const RECORDED = [
    'roll up operator metrics',
    'sweep water-body coverage',
    'prune bounty gate events',
    'prune client signal events',
  ];

  test('exactly the four Analytics mutation crons take it', () => {
    const flagged = CRON_JOBS.filter(
      (e) =>
        (ANALYTICS_JOBS as readonly string[]).includes(e.name) &&
        e.kind === 'mutation' &&
        e.passesTick === true,
    ).map((e) => e.name);
    expect(flagged.sort()).toEqual([...RECORDED].sort());
    // The body-summary sweep is an action: it has its tick some other way.
    expect(cronJob('sweep body summaries')?.kind).toBe('action');
  });

  test.each(RECORDED)(
    '%s: its validator takes `tickAt`; a tick is recorded, never failed',
    async (job) => {
      const t = convexTest(schema, modules);
      await t.mutation(internal.cronRuns.tickMutation, { job });
      const beat = await t.run((ctx) =>
        ctx.db
          .query('cronHeartbeats')
          .withIndex('by_job', (q) => q.eq('job', job))
          .first(),
      );
      expect(beat?.lastOutcome).not.toBe('failed');
      expect(beat?.lastError).toBeUndefined();
    },
  );

  test('the rollup stays one of Health’s runnable six', () => {
    expect(HEALTH_RUNNABLE).toContain(ANALYTICS_ROLLUP_JOB);
  });
});
