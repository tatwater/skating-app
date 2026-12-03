/**
 * **The rollovers' two daily checks in the registry, held to core** (B01-8h-2, provisional D424): each
 * at its `ROLLOVER_DAILY_TIMES` UTC time, registered so, and each its own minute among every
 * fixed-time cron (the `retentionSchedule.test.ts` / `analyticsSchedule.test.ts` shape).
 */

import {
  HEALTH_FAMILY_OF,
  ROLLOVER_DAILY_TIMES,
  ROLLOVER_JOBS,
  sixHourlyTimes,
} from '@skating/core';
import { describe, expect, test } from 'vitest';
import { CRON_JOBS, cronJob } from './cronJobs';
import crons from './crons';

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

describe('the two daily checks (provisional D424)', () => {
  test('the registry holds each at its fixed UTC time, and registers it so', () => {
    const registered = (crons as unknown as { crons: Record<string, { schedule: unknown }> }).crons;
    for (const [job, at] of Object.entries(ROLLOVER_DAILY_TIMES)) {
      expect(cronJob(job)?.schedule, job).toEqual({ daily: at });
      expect(registered[job]?.schedule, job).toEqual({ type: 'daily', ...at });
    }
    expect(Object.keys(ROLLOVER_DAILY_TIMES).sort()).toEqual([...ROLLOVER_JOBS].sort());
  });

  test('none shares its minute with any other fixed-time cron', () => {
    const taken = takenMinutes();
    for (const [job, at] of Object.entries(ROLLOVER_DAILY_TIMES)) {
      expect(taken.get(at.hourUTC * 60 + at.minuteUTC), job).toEqual([job]);
    }
  });

  test('both are in the registry and in the Rollovers family', () => {
    for (const job of ROLLOVER_JOBS) {
      expect(cronJob(job), job).not.toBeNull();
      expect(HEALTH_FAMILY_OF[job], job).toBe('rollovers');
    }
  });
});
