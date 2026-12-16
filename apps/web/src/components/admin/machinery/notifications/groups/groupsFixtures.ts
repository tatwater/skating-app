import type { GroupMailDaysRead, SkatingGroupRow } from './groupsModel';

/**
 * **The *Groups* tab's fixtures** (B08-3a): the four groups as the seed writes them plus a dev test
 * group turned off, and 14 UTC days of counts ending 16 Dec 2026.
 */

export const NOW = Date.parse('2026-12-16T15:00:00Z');
const DAY = 86_400_000;
export const TODAY = Math.floor(NOW / DAY) * DAY;
export const FROM = TODAY - 13 * DAY;

const group = (
  id: string,
  name: string,
  slug: string,
  states: string[],
  over: Partial<SkatingGroupRow> = {},
): SkatingGroupRow =>
  ({
    id,
    name,
    address: `${slug}@googlegroups.com`,
    states,
    test: false,
    active: true,
    updatedAt: NOW - 3 * DAY,
    ...over,
  }) as SkatingGroupRow;

export const ADK = group('k1adk', 'ADKNordicSkating', 'adknordicskating', ['NY']);
export const TEST_GROUP = group('k1test', 'Gli test group 1', 'gli-test-group-1', ['NH', 'VT'], {
  test: true,
  active: false,
});
export const ME = group('k1me', 'MENordicSkating', 'menordicskating', ['ME']);
export const NH = group('k1nh', 'NHNordicSkating', 'nhnordicskating', ['NH']);
export const VT = group('k1vt', 'VTNordicskating', 'vtnordicskating', ['VT']);

/** By name, as `machineryGroups.groups` answers. */
export const GROUPS: SkatingGroupRow[] = [ADK, TEST_GROUP, ME, NH, VT];

const row = (
  daysAgo: number,
  groupId: string | null,
  count: number,
  more: { failed?: number; capped?: number } = {},
) =>
  ({
    day: TODAY - daysAgo * DAY,
    groupId,
    count,
    failed: more.failed ?? 0,
    capped: more.capped ?? 0,
  }) as GroupMailDaysRead['rows'][number];

export const DAYS: GroupMailDaysRead = {
  from: FROM,
  to: TODAY,
  rows: [
    row(13, VT.id, 4),
    row(5, VT.id, 7, { failed: 1 }),
    row(0, VT.id, 3),
    row(2, NH.id, 2),
    row(0, ME.id, 1),
    row(1, null, 2),
    row(0, ADK.id, 0, { capped: 5 }),
  ],
};

export const DAYS_EMPTY: GroupMailDaysRead = { from: FROM, to: TODAY, rows: [] };
