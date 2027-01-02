import { healthFamilyJobs, healthFamilyPathOf } from '@skating/core';
import { describe, expect, it } from 'vitest';

import { bodyConsoleHref, validateBodySearch } from '../body/frame/bodySearch';
import {
  CAMS_PATH,
  camsHref,
  LAKE_CAM_JOB_TABS,
  LAKE_CAM_JOBS,
  validateCamsSearch,
} from './camsSearch';
import { rowLinkOf } from './health/healthRowLink';

const CAM = `cam${'1'.padStart(29, '0')}`;

describe('the page’s place in the URL', () => {
  it('keeps a camera and one of its three jobs, and drops everything else', () => {
    expect(validateCamsSearch({ cam: ` ${CAM} `, job: LAKE_CAM_JOBS[1], x: 1 })).toEqual({
      cam: CAM,
      job: LAKE_CAM_JOBS[1],
    });
    expect(validateCamsSearch({ cam: '../x', job: 'refresh hazard weather' })).toEqual({});
    expect(validateCamsSearch({ cam: 7, job: null })).toEqual({});
  });

  it('is where core says the family’s page is, with the family’s own jobs', () => {
    expect(healthFamilyPathOf('lakeCams')).toBe(CAMS_PATH);
    expect([...LAKE_CAM_JOBS].sort()).toEqual([...healthFamilyJobs('lakeCams')].sort());
  });

  it('names each job’s tab apart from the others', () => {
    expect(new Set(Object.values(LAKE_CAM_JOB_TABS)).size).toBe(LAKE_CAM_JOBS.length);
  });

  it('opens a job’s runs from Health’s row for it', () => {
    for (const job of LAKE_CAM_JOBS) {
      const link = rowLinkOf(job);
      const to = new URL((link as { to: string }).to, 'https://x.invalid');
      expect(to.pathname).toBe(CAMS_PATH);
      expect(validateCamsSearch(Object.fromEntries(to.searchParams))).toEqual({ job });
    }
  });

  it('is a way back a lake’s page will take', () => {
    const edit = new URL(bodyConsoleHref('lake1', camsHref(CAM), 'cams'), 'https://x.invalid');
    expect(validateBodySearch(Object.fromEntries(edit.searchParams)).from).toBe(camsHref(CAM));
  });
});
