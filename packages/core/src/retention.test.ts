import { describe, expect, test } from 'vitest';
import { sixHourlyTimes } from './cronLiveness';
import { healthFamilyJobs } from './healthFamilies';
import {
  RETENTION_CHAINED,
  RETENTION_COUNTS,
  RETENTION_DAILY_TIMES,
  RETENTION_GROUPS,
  RETENTION_JOBS,
  RETENTION_SIX_HOURLY_TIMES,
} from './retention';

describe('Retention’s crons', () => {
  test('are exactly the retention family (D357)', () => {
    expect([...RETENTION_JOBS].sort()).toEqual(healthFamilyJobs('retention').sort());
  });
  test('each is in exactly one group', () => {
    const grouped = RETENTION_GROUPS.flatMap((g) => g.jobs);
    expect(grouped.sort()).toEqual([...RETENTION_JOBS].sort());
    expect(new Set(grouped).size).toBe(grouped.length);
  });
  test('each changed count is one it reports', () => {
    for (const job of RETENTION_JOBS) {
      const spec = RETENTION_COUNTS[job];
      expect(spec.changed.length).toBeGreaterThan(0);
      for (const k of spec.changed) expect(spec.keys).toContain(k);
    }
  });
  test('a chained prune reports its passes', () => {
    for (const job of RETENTION_CHAINED) expect(RETENTION_COUNTS[job].keys).toContain('passes');
  });
  test('the six-hourly times are five chained prunes, each its own minute, clear of the fixed windows', () => {
    const jobs = Object.keys(RETENTION_SIX_HOURLY_TIMES);
    for (const job of jobs) expect(RETENTION_CHAINED).toContain(job);
    expect(jobs).toHaveLength(5);
    const minutes = Object.values(RETENTION_SIX_HOURLY_TIMES).flatMap((t) =>
      sixHourlyTimes(t).map(([h, m]) => h * 60 + m),
    );
    expect(new Set(minutes).size).toBe(20);
    // 05:00–07:15 (the weekly walks, the daily sweeps, the weather appends) and 09:40–11:30.
    for (const m of minutes) {
      expect(m >= 5 * 60 && m <= 7 * 60 + 15, String(m)).toBe(false);
      expect(m >= 9 * 60 + 40 && m <= 11 * 60 + 30, String(m)).toBe(false);
    }
  });
  test('the daily times are ten minutes apart, inside 06:00–06:59 UTC', () => {
    const minutes = Object.values(RETENTION_DAILY_TIMES).map((t) => t.hourUTC * 60 + t.minuteUTC);
    expect(new Set(minutes).size).toBe(minutes.length);
    for (const m of minutes) expect(m >= 360 && m < 420).toBe(true);
  });
});
