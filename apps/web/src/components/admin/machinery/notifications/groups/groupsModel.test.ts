import { describe, expect, it } from 'vitest';

import { DAYS, DAYS_EMPTY, FROM, GROUPS, TODAY, VT } from './groupsFixtures';
import { dayGridOf, deletionWords, draftOf, draftReady } from './groupsModel';
import * as G from './groupsWords';

const DAY = 86_400_000;

describe('the day grid', () => {
  it('14 UTC days, oldest first, each labeled in UTC', () => {
    const grid = dayGridOf(GROUPS, DAYS);
    expect(grid.days).toHaveLength(14);
    expect(grid.days[0]?.at).toBe(FROM);
    expect(grid.days.at(-1)).toEqual({ at: TODAY, label: '16 Dec' });
    expect(grid.days[0]?.label).toBe('3 Dec');
  });

  it('a row per group in the list’s order, then the unmatched; counts in their day’s column', () => {
    const grid = dayGridOf(GROUPS, DAYS);
    expect(grid.rows.map((r) => r.name)).toEqual([...GROUPS.map((g) => g.name), G.UNMATCHED]);
    const vt = grid.rows.find((r) => r.key === VT.id);
    expect(vt?.cells[0]).toBe(4);
    expect(vt?.cells[8]).toBe(7);
    expect(vt?.cells[13]).toBe(3);
    expect(vt).toMatchObject({ total: 14, failed: 1, capped: 0 });
    expect(grid.rows.at(-1)).toMatchObject({ unmatched: true, total: 2 });
    expect(grid.rows.find((r) => r.name === 'ADKNordicSkating')).toMatchObject({
      total: 0,
      capped: 5,
    });
    expect(grid.rows.find((r) => r.name === 'Gli test group 1')).toMatchObject({
      test: true,
      active: false,
    });
    expect(grid.empty).toBe(false);
  });

  it('a row for a group the list lacks, or outside the window, is left out', () => {
    const grid = dayGridOf(GROUPS, {
      ...DAYS_EMPTY,
      rows: [
        { day: TODAY, groupId: 'k1gone', count: 9, failed: 0, capped: 0 },
        { day: TODAY + DAY, groupId: null, count: 9, failed: 0, capped: 0 },
        { day: FROM - DAY, groupId: null, count: 9, failed: 0, capped: 0 },
      ] as never,
    });
    expect(grid.rows.every((r) => r.total === 0)).toBe(true);
    expect(grid.empty).toBe(true);
  });

  it('nothing counted is empty; only a cap counts as something', () => {
    expect(dayGridOf(GROUPS, DAYS_EMPTY).empty).toBe(true);
    expect(dayGridOf([], DAYS_EMPTY).rows.map((r) => r.key)).toEqual(['unmatched']);
  });
});

describe('the editor’s draft', () => {
  it('a new group is blank and active; an existing one is its own fields', () => {
    expect(draftOf(null)).toEqual({ name: '', address: '', states: [], test: false, active: true });
    const d = draftOf(VT);
    expect(d).toEqual({
      name: 'VTNordicskating',
      address: 'vtnordicskating@googlegroups.com',
      states: ['VT'],
      test: false,
      active: true,
    });
    d.states.push('NH');
    expect(VT.states).toEqual(['VT']);
  });

  it('is ready with a name, an address and a state', () => {
    expect(draftReady(draftOf(VT))).toBe(true);
    expect(draftReady({ ...draftOf(VT), name: '  ' })).toBe(false);
    expect(draftReady({ ...draftOf(VT), address: '' })).toBe(false);
    expect(draftReady({ ...draftOf(VT), states: [] })).toBe(false);
  });
});

describe('the deletion’s line', () => {
  it('so far while it runs; done with what it deleted', () => {
    expect(deletionWords({ startedAt: 0, deleted: 64, waiting: 0, done: false })).toBe(
      'Deleting · 64 so far',
    );
    expect(deletionWords({ startedAt: 0, deleted: 3, waiting: 2, done: false })).toBe(
      'Deleted 3 so far · waiting for 2 messages still coming in',
    );
    expect(deletionWords({ startedAt: 0, deleted: 133, waiting: 0, done: true })).toBe(
      'Done · deleted 133 messages',
    );
    expect(deletionWords({ startedAt: 0, deleted: 0, waiting: 0, done: true })).toBe(
      'Done · there were no messages from that address',
    );
  });
});
