/**
 * Every cron belongs to one family, and every family entry is a cron (B01-8e, D357): core's family
 * and title tables held to the registry both ways, so a cron added without a family (or left in the
 * table after it is removed) fails here. Core can't import the registry, so the check lives here.
 */

import { HEALTH_FAMILY_OF, HEALTH_TITLE_OF, healthFamilyOf } from '@skating/core';
import { describe, expect, test } from 'vitest';
import { CRON_JOBS, HEALTH_RUNNABLE, WEATHER_PAGE_JOBS } from './cronJobs';
import { IMAGERY_CRON_JOBS } from './imageryLive';

const names = CRON_JOBS.map((j) => j.name);

describe('the cron families against the registry (D357)', () => {
  test('every registered cron has a family, and every family entry is registered', () => {
    expect(names).toHaveLength(53);
    expect(names.filter((n) => healthFamilyOf(n) === null)).toEqual([]);
    expect(Object.keys(HEALTH_FAMILY_OF).filter((n) => !names.includes(n))).toEqual([]);
  });

  test('every registered cron has a title, and no title names a cron that is gone', () => {
    expect(names.filter((n) => !Object.hasOwn(HEALTH_TITLE_OF, n))).toEqual([]);
    expect(Object.keys(HEALTH_TITLE_OF).filter((n) => !names.includes(n))).toEqual([]);
  });

  test("the built pages' families are exactly the crons those pages draw", () => {
    const weather = names.filter((n) => HEALTH_FAMILY_OF[n] === 'weather');
    expect(weather.sort()).toEqual([...WEATHER_PAGE_JOBS].sort());
    const imagery = names.filter((n) => HEALTH_FAMILY_OF[n] === 'imagery');
    expect(imagery.sort()).toEqual([...new Set(Object.values(IMAGERY_CRON_JOBS))].sort());
  });

  test("Health's runnable crons are registered, and none belongs to a built page", () => {
    for (const job of HEALTH_RUNNABLE) {
      expect(names).toContain(job);
      expect(['weather', 'imagery']).not.toContain(HEALTH_FAMILY_OF[job]);
    }
  });
});
