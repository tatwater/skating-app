import { describe, expect, it } from 'vitest';
import {
  HEALTH_FAMILIES,
  HEALTH_FAMILY_OF,
  HEALTH_FAMILY_PAGE,
  HEALTH_FAMILY_TITLE,
  HEALTH_HEARTBEAT_CELLS,
  HEALTH_TITLE_OF,
  healthFamilyJobs,
  healthFamilyOf,
  healthTitleOf,
} from './healthFamilies';

// The registry side (every `CRON_JOBS` name has a family and a title, and no stale entry) is held by
// the Convex package's `healthFamilies.test.ts`, which can import the registry.

describe('the cron families (D357)', () => {
  it('names 58 crons, each in one family, and every family has at least one', () => {
    expect(Object.keys(HEALTH_FAMILY_OF)).toHaveLength(58);
    for (const family of HEALTH_FAMILIES)
      expect(healthFamilyJobs(family).length).toBeGreaterThan(0);
    const sizes = Object.fromEntries(HEALTH_FAMILIES.map((f) => [f, healthFamilyJobs(f).length]));
    expect(sizes).toEqual({
      weather: 7,
      imagery: 3,
      notifications: 3,
      rollovers: 2,
      analytics: 5,
      retention: 18,
      privacy: 5,
      lists: 5,
      people: 4,
      geometry: 4,
      machinery: 2,
    });
  });

  it('titles exactly the crons it files', () => {
    expect(Object.keys(HEALTH_TITLE_OF).sort()).toEqual(Object.keys(HEALTH_FAMILY_OF).sort());
    for (const title of Object.values(HEALTH_TITLE_OF)) {
      expect(title.charAt(0)).toBe(title.charAt(0).toUpperCase());
    }
  });

  it('names the image sweep for every inbox it sweeps, not support’s alone', () => {
    expect(healthTitleOf('sweep email images')).toBe('Sweep emailed images');
  });

  it('gives every family a page status and a title, and no catch-all', () => {
    for (const family of HEALTH_FAMILIES) {
      expect(HEALTH_FAMILY_PAGE[family]).toBeDefined();
      expect(HEALTH_FAMILY_TITLE[family]).toBeTruthy();
    }
    expect(HEALTH_FAMILIES).not.toContain('other');
    // Every family's page is built (the four last ones in B01-8i); none waits on a board.
    expect(HEALTH_FAMILIES.filter((f) => HEALTH_FAMILY_PAGE[f] === 'future')).toEqual([]);
    expect(HEALTH_FAMILIES.filter((f) => HEALTH_FAMILY_PAGE[f] === 'mocked')).toEqual([]);
    expect(HEALTH_FAMILIES.filter((f) => HEALTH_FAMILY_PAGE[f] === 'built')).toEqual([
      'weather',
      'imagery',
      'notifications',
      'rollovers',
      'analytics',
      'retention',
      'privacy',
      'lists',
      'people',
      'geometry',
    ]);
  });

  it('keeps account deletions on Retention and the erasure and consent crons on Privacy', () => {
    expect(HEALTH_FAMILY_OF['finalize account deletions']).toBe('retention');
    expect(healthFamilyJobs('privacy')).toEqual([
      'erase withdrawn content',
      'settle photos erasure let go of',
      'retry parked erasure work',
      'prune terms readings',
      'purge due consent records',
    ]);
  });

  it('draws twelve heartbeat cells, two rows of six', () => {
    expect(HEALTH_HEARTBEAT_CELLS).toHaveLength(12);
    expect(HEALTH_HEARTBEAT_CELLS[0]).toBe('onYourMachine');
    expect(HEALTH_HEARTBEAT_CELLS.slice(1)).toEqual([...HEALTH_FAMILIES]);
  });

  it('answers null and a capitalized fallback for a name it does not know', () => {
    expect(healthFamilyOf('pump live satellite imagery')).toBe('imagery');
    expect(healthFamilyOf('no such cron')).toBeNull();
    expect(healthFamilyOf('toString')).toBeNull();
    expect(healthTitleOf('refresh nws alerts')).toBe('Refresh NWS alerts');
    expect(healthTitleOf('no such cron')).toBe('No such cron');
  });
});
