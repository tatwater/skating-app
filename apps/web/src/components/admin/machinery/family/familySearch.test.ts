import { describe, expect, test } from 'vitest';
import { familyHref, familySearchValidator } from './familySearch';

const validate = familySearchValidator(['prune oauth states', 'expire bounties'] as const);

describe('a family page’s search', () => {
  test('keeps a cron of the family and a run id', () => {
    expect(validate({ job: ' expire bounties ', run: 'j57abc123def456ghi789jkl012mno34' })).toEqual(
      {
        job: 'expire bounties',
        run: 'j57abc123def456ghi789jkl012mno34',
      },
    );
  });
  test('drops a cron of another family, and anything of the wrong shape', () => {
    expect(validate({ job: 'refresh nws alerts', run: 'not an id!', other: 1 })).toEqual({});
    expect(validate({ job: 3, run: null })).toEqual({});
  });
  test('builds the URL', () => {
    expect(familyHref('/admin/machinery/retention')).toBe('/admin/machinery/retention');
    expect(familyHref('/admin/machinery/retention', { job: 'expire bounties' })).toBe(
      '/admin/machinery/retention?job=expire+bounties',
    );
  });
});
