import { HEALTH_FAMILY_OF, HEALTH_FAMILY_PAGE } from '@skating/core';
import { describe, expect, it } from 'vitest';

import {
  healthDrawerJobOf,
  healthHref,
  healthRedirectOf,
  validateHealthSearch,
} from './healthSearch';

describe('Machinery › Health’s search', () => {
  it('keeps a drawer cron and drops everything else', () => {
    // Every family's page is built (B01-8i): only Health's own upkeep opens the drawer.
    expect(validateHealthSearch({ job: 'prune cron records', run: 'x', q: 'y' })).toEqual({
      job: 'prune cron records',
    });
    expect(validateHealthSearch({ job: 'reset lapsed suspensions' })).toEqual({});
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
    expect(healthDrawerJobOf('Reset lapsed suspensions')).toBeNull();
    expect(healthDrawerJobOf('nothing like a cron')).toBeNull();
    expect(healthDrawerJobOf(7)).toBeNull();
    expect(healthDrawerJobOf(undefined)).toBeNull();
  });

  it('sends an old drawer link for a built family’s cron to its page (Ma105); keeps the rest', () => {
    expect(healthRedirectOf('?job=sweep+orphan+photos')).toBe(
      '/admin/machinery/retention?job=sweep+orphan+photos',
    );
    expect(healthRedirectOf('?job=%20expire%20bounties%20')).toBe(
      '/admin/machinery/retention?job=expire+bounties',
    );
    expect(healthRedirectOf('?job=flush+notification+queue')).toBe(
      '/admin/machinery/notifications?job=flush+notification+queue',
    );
    expect(healthRedirectOf('?job=demote+inactive+bodies+at+the+rollover')).toBe(
      '/admin/machinery/rollovers?job=demote+inactive+bodies+at+the+rollover',
    );
    expect(healthRedirectOf('?job=roll+up+operator+metrics')).toBe(
      '/admin/machinery/analytics?job=roll+up+operator+metrics',
    );
    expect(healthRedirectOf('?job=reset+lapsed+suspensions')).toBe(
      '/admin/machinery/people?job=reset+lapsed+suspensions',
    );
    expect(healthRedirectOf('?job=erase+withdrawn+content')).toBe(
      '/admin/machinery/privacy?job=erase+withdrawn+content',
    );
    expect(healthRedirectOf('?job=repair+inbox+items+drift')).toBe(
      '/admin/machinery/lists?job=repair+inbox+items+drift',
    );
    expect(healthRedirectOf('?job=find+bodies+missing+geometry')).toBe(
      '/admin/machinery/geometry?job=find+bodies+missing+geometry',
    );
    expect(healthRedirectOf('?job=pump+live+satellite+imagery')).toBe(
      '/admin/machinery/imagery?runs=pump',
    );
    // Every built family's cron goes; no other does.
    for (const [job, family] of Object.entries(HEALTH_FAMILY_OF)) {
      const to = healthRedirectOf(`?${new URLSearchParams({ job })}`);
      if (HEALTH_FAMILY_PAGE[family] === 'built')
        expect(to).toMatch(/^\/admin\/machinery\/(?!health)/);
      else expect(to).toBeNull();
    }
    expect(healthRedirectOf('?job=prune+cron+records')).toBeNull();
    expect(healthRedirectOf('?job=nothing+like+a+cron')).toBeNull();
    expect(healthRedirectOf('')).toBeNull();
  });

  it('writes the page’s URL, the drawer’s cron encoded', () => {
    expect(healthHref()).toBe('/admin/machinery/health');
    expect(healthHref('prune cron records')).toBe('/admin/machinery/health?job=prune+cron+records');
  });
});
