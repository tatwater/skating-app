import { describe, expect, test } from 'vitest';
import { notificationsHref, notificationsSearchValidator, tabOf } from './notificationsSearch';

const ID = 'j57abc123def456ghi789jkl012mno34';
const PATH = '/admin/machinery/notifications';

describe('the Notifications page’s search', () => {
  test('keeps a cron of the family, a run, the staff tab and a staff email', () => {
    expect(
      notificationsSearchValidator({
        job: ' flush notification queue ',
        run: ID,
        tab: 'staff',
        mail: ` ${ID} `,
      }),
    ).toEqual({ job: 'flush notification queue', run: ID, tab: 'staff', mail: ID });
  });

  test('drops another family’s cron, an unknown tab and anything of the wrong shape', () => {
    expect(
      notificationsSearchValidator({ job: 'expire bounties', tab: 'skaters', mail: 'x!', run: 3 }),
    ).toEqual({});
    expect(notificationsSearchValidator({ tab: 'STAFF', other: 1 })).toEqual({});
  });

  test('the tab: staff or groups only when asked', () => {
    expect(tabOf({})).toBe('skaters');
    expect(tabOf({ tab: 'staff' })).toBe('staff');
    expect(tabOf({ tab: 'groups' })).toBe('groups');
    expect(notificationsSearchValidator({ tab: ' groups ' })).toEqual({ tab: 'groups' });
    expect(notificationsHref(PATH, { tab: 'groups' })).toBe(`${PATH}?tab=groups`);
  });

  test('builds the URL', () => {
    expect(notificationsHref(PATH)).toBe(PATH);
    expect(notificationsHref(PATH, { tab: 'staff', mail: ID })).toBe(
      `${PATH}?tab=staff&mail=${ID}`,
    );
    expect(notificationsHref(PATH, { job: 'retry parked notifications', run: ID })).toBe(
      `${PATH}?job=retry+parked+notifications&run=${ID}`,
    );
  });
});
