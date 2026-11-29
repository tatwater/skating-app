import { HEALTH_FAMILY_OF, HEALTH_FAMILY_PAGE } from '@skating/core';
import { describe, expect, it } from 'vitest';

import { healthDrawerJobOf, healthHref, validateHealthSearch } from './healthSearch';

describe('Machinery › Health’s search', () => {
  it('keeps a drawer cron and drops everything else', () => {
    expect(validateHealthSearch({ job: 'retry parked notifications', run: 'x', q: 'y' })).toEqual({
      job: 'retry parked notifications',
    });
    expect(validateHealthSearch({})).toEqual({});
  });

  it('takes every cron whose family has no built page, trimmed; never a built page’s cron', () => {
    for (const [job, family] of Object.entries(HEALTH_FAMILY_OF)) {
      const built = HEALTH_FAMILY_PAGE[family] === 'built';
      expect(healthDrawerJobOf(` ${job} `)).toBe(built ? null : job);
    }
    // Health's own upkeep opens the drawer on Health too.
    expect(healthDrawerJobOf('prune cron records')).toBe('prune cron records');
    expect(healthDrawerJobOf('refresh nws alerts')).toBeNull();
  });

  it('drops a name the registry doesn’t hold, and a value of the wrong shape', () => {
    expect(healthDrawerJobOf('Retry parked notifications')).toBeNull();
    expect(healthDrawerJobOf('nothing like a cron')).toBeNull();
    expect(healthDrawerJobOf(7)).toBeNull();
    expect(healthDrawerJobOf(undefined)).toBeNull();
  });

  it('writes the page’s URL, the drawer’s cron encoded', () => {
    expect(healthHref()).toBe('/admin/machinery/health');
    expect(healthHref('prune cron records')).toBe('/admin/machinery/health?job=prune+cron+records');
  });
});
