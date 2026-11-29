import { describe, expect, it } from 'vitest';

import { EVERY_RUNNABLE_LISTED, HEALTH_RUNNABLE_JOBS, isHealthRunnable } from './machineryTypes';

describe('Health’s six (Run now)', () => {
  it('lists every cron the write takes, and only those', () => {
    expect(HEALTH_RUNNABLE_JOBS).toHaveLength(6);
    expect(EVERY_RUNNABLE_LISTED).toBe(true);
    for (const job of HEALTH_RUNNABLE_JOBS) expect(isHealthRunnable(job)).toBe(true);
  });

  it('refuses a cron the write refuses by name', () => {
    for (const job of [
      'prune cron records',
      'refresh hazard weather',
      'reconcile clerk ban locks',
    ]) {
      expect(isHealthRunnable(job)).toBe(false);
    }
  });
});
