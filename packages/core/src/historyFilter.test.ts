import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BODY_HISTORY_GROUPS,
  BODY_HISTORY_OFFERED,
  bodyHistoryGroupOf,
  compareHistoryRows,
  groupNeedsTarget,
  HISTORY_GROUP_LABELS,
  historyWindow,
  isBodyHistoryGroup,
  isFiltered,
  isOlderThan,
  isPersonHistoryGroup,
  PERSON_HISTORY_GROUPS,
  personHistoryGroupOf,
} from './historyFilter';

describe('history groups', () => {
  it('places a shared verb by its target', () => {
    expect(bodyHistoryGroupOf('remove', 'waterBodySubArea')).toBe('places');
    expect(bodyHistoryGroupOf('remove', 'parkingArea')).toBe('access');
    expect(bodyHistoryGroupOf('hide', 'report')).toBe('record');
    expect(bodyHistoryGroupOf('restore', 'waterbody')).toBe('standing');
    expect(bodyHistoryGroupOf('hide', 'hazard')).toBe('hazards');
    // A target no group holds, and one not known yet, place it nowhere.
    expect(bodyHistoryGroupOf('hide', 'supportTicket')).toBeNull();
    expect(bodyHistoryGroupOf('hide', undefined)).toBeNull();
    expect(groupNeedsTarget('hide')).toBe(true);
    expect(groupNeedsTarget('set_moderator_towns')).toBe(false);
  });

  it('places every other verb by the verb alone', () => {
    expect(bodyHistoryGroupOf('set_moderator_towns', 'waterbody')).toBe('names');
    // Names keeps names only; what is known about the body is Data (the founder, 2026-12-16).
    for (const verb of ['set_water_body_name', 'set_aliases', 'set_class']) {
      expect(bodyHistoryGroupOf(verb, 'waterbody')).toBe('names');
    }
    for (const verb of [
      'set_lake_depth',
      'choose_depth_source',
      'set_imagery_override',
      'set_satellite_imagery',
      'set_reference_links',
      'set_weather_sample_points',
    ]) {
      expect(bodyHistoryGroupOf(verb, 'waterbody')).toBe('data');
    }
    expect(HISTORY_GROUP_LABELS.data).toBe('Data');
    expect(bodyHistoryGroupOf('set_parking_area', 'parkingArea')).toBe('access');
    expect(bodyHistoryGroupOf('create_landmark', undefined)).toBe('places');
    expect(bodyHistoryGroupOf('merge_hazards', 'hazard')).toBe('hazards');
    expect(bodyHistoryGroupOf('set_standing', 'waterbody')).toBe('standing');
    expect(bodyHistoryGroupOf('resolve_flag', 'contentFlag')).toBe('record');
    // The machinery's verbs are in no body group.
    expect(bodyHistoryGroupOf('run_cron', 'cronJob')).toBeNull();
  });

  it('places a person’s rows', () => {
    expect(personHistoryGroupOf('suspend')).toBe('discipline');
    expect(personHistoryGroupOf('grant_role')).toBe('role');
    expect(personHistoryGroupOf('set_posting_permission')).toBe('standing');
    expect(personHistoryGroupOf('hide')).toBe('record');
    expect(personHistoryGroupOf('set_moderator_towns')).toBeNull();
  });

  it('offers every kind on a body, Hazards included, now its rows are linked', () => {
    expect(BODY_HISTORY_OFFERED).toEqual([
      'names',
      'data',
      'places',
      'access',
      'standing',
      'hazards',
      'record',
    ]);
  });

  it('places what became of a post, a pin or an alert by its target', () => {
    for (const verb of ['author_delete', 'erase', 'overturn_verdict']) {
      expect(groupNeedsTarget(verb)).toBe(true);
      for (const target of ['report', 'post', 'comment', 'photo', 'contentFlag']) {
        expect(bodyHistoryGroupOf(verb, target)).toBe('record');
      }
      expect(bodyHistoryGroupOf(verb, 'hazard')).toBe('hazards');
      expect(bodyHistoryGroupOf(verb, 'hazardRecurrence')).toBe('hazards');
      expect(bodyHistoryGroupOf(verb, 'accessAlert')).toBe('access');
      // A request's erasure stays where it was, and an unknown target places it nowhere yet.
      expect(bodyHistoryGroupOf(verb, 'waterBodyRequest')).toBe('record');
      expect(bodyHistoryGroupOf(verb, undefined)).toBeNull();
    }
    for (const [verb, target, group] of [
      ['hide', 'post', 'record'],
      ['remove', 'comment', 'record'],
      ['restore', 'photo', 'record'],
      ['purge_photo', 'photo', 'record'],
      ['hide', 'accessAlert', 'access'],
      ['retract_access_alert', 'accessAlert', 'access'],
      ['author_resolve_access_alert', 'accessAlert', 'access'],
      ['suppress_recurrence', 'hazardRecurrence', 'hazards'],
      ['unmerge_hazards', 'hazard', 'hazards'],
    ] as const) {
      expect(bodyHistoryGroupOf(verb, target)).toBe(group);
    }
    // A person's History keeps them all under The record.
    expect(personHistoryGroupOf('erase')).toBe('record');
  });

  it('labels every group and tells the two lists apart', () => {
    for (const g of [...BODY_HISTORY_GROUPS, ...PERSON_HISTORY_GROUPS]) {
      expect(HISTORY_GROUP_LABELS[g]).toMatch(/^[A-Z]/);
    }
    expect(isBodyHistoryGroup('places')).toBe(true);
    expect(isBodyHistoryGroup('discipline')).toBe(false);
    expect(isBodyHistoryGroup(3)).toBe(false);
    expect(isPersonHistoryGroup('role')).toBe(true);
    expect(isPersonHistoryGroup('places')).toBe(false);
    expect(isPersonHistoryGroup(null)).toBe(false);
  });
});

describe('the window and the order', () => {
  it('reads both ends and the cursor', () => {
    expect(historyWindow({})).toEqual({ lo: 0, hi: Number.MAX_SAFE_INTEGER });
    expect(historyWindow({ from: 10, to: 20 })).toEqual({ lo: 10, hi: 20 });
    expect(historyWindow({ from: 10, to: 20 }, { at: 15, id: 'x' })).toEqual({ lo: 10, hi: 15 });
    expect(historyWindow({ to: 20 }, { at: 25, id: 'x' })).toEqual({ lo: 0, hi: 20 });
    expect(historyWindow({ from: Number.NaN, to: Number.POSITIVE_INFINITY })).toEqual({
      lo: 0,
      hi: Number.MAX_SAFE_INTEGER,
    });
  });

  it('says whether anything narrows', () => {
    expect(isFiltered({})).toBe(false);
    expect(isFiltered({ group: 'places' })).toBe(true);
    expect(isFiltered({ from: 1 })).toBe(true);
    expect(isFiltered({ to: 1 })).toBe(true);
    expect(isFiltered({ actor: 'machine' })).toBe(true);
  });

  it('pages with no row twice and none lost (property)', () => {
    const row = fc.record({ at: fc.integer({ min: 0, max: 20 }), id: fc.string({ maxLength: 3 }) });
    fc.assert(
      fc.property(
        fc.uniqueArray(row, { selector: (r) => `${r.at}:${r.id}` }),
        fc.nat(5),
        (rows, k) => {
          const sorted = [...rows].sort(compareHistoryRows);
          const size = k + 1;
          const seen: string[] = [];
          let cursor: { at: number; id: string } | undefined;
          for (let guard = 0; guard <= sorted.length; guard++) {
            const page = sorted
              .filter((r) => cursor === undefined || isOlderThan(r, cursor))
              .slice(0, size);
            if (page.length === 0) break;
            seen.push(...page.map((r) => `${r.at}:${r.id}`));
            cursor = page[page.length - 1];
          }
          expect(seen).toEqual(sorted.map((r) => `${r.at}:${r.id}`));
        },
      ),
    );
  });

  it('orders a tie by id, descending', () => {
    expect(compareHistoryRows({ at: 1, id: 'a' }, { at: 1, id: 'b' })).toBe(1);
    expect(compareHistoryRows({ at: 1, id: 'b' }, { at: 1, id: 'a' })).toBe(-1);
    expect(compareHistoryRows({ at: 1, id: 'a' }, { at: 1, id: 'a' })).toBe(0);
    expect(compareHistoryRows({ at: 2, id: 'a' }, { at: 1, id: 'b' })).toBeLessThan(0);
  });
});
