import { BODY_HISTORY_GROUPS, PERSON_HISTORY_GROUPS } from '@skating/core';
import { describe, expect, it } from 'vitest';
import {
  filterArgs,
  filteredHead,
  filterOf,
  filterSummary,
  historyParamsOf,
  isCalendarDay,
  isFilterOn,
  NO_FILTER,
  noMatchWords,
  searchOfFilter,
  shownWords,
  validateHistorySearch,
  withFilter,
} from './historyFilter';

const NOW = Date.UTC(2026, 9, 14, 16); // Wed 14 Oct 2026, noon in New York

describe('the address', () => {
  it('keeps only valid params, a group only of the page’s own kinds', () => {
    expect(
      validateHistorySearch(
        { hwhat: 'places', hwhen: 'last30', hwho: 'abc123', tab: 'names' },
        BODY_HISTORY_GROUPS,
      ),
    ).toEqual({ hwhat: 'places', hwhen: 'last30', hwho: 'abc123' });
    // A person's kind on a body, a made-up kind, a bad actor: dropped.
    expect(validateHistorySearch({ hwhat: 'discipline' }, BODY_HISTORY_GROUPS)).toEqual({});
    expect(validateHistorySearch({ hwhat: 'toString' })).toEqual({});
    expect(validateHistorySearch({ hwho: 'a b' })).toEqual({});
    expect(validateHistorySearch({ hwhat: 'discipline' }, PERSON_HISTORY_GROUPS)).toEqual({
      hwhat: 'discipline',
    });
  });

  it('keeps a range only with both days, in order', () => {
    expect(
      validateHistorySearch({ hwhen: 'range', hfrom: '2026-09-30', hto: '2026-09-01' }),
    ).toEqual({ hwhen: 'range', hfrom: '2026-09-01', hto: '2026-09-30' });
    expect(validateHistorySearch({ hwhen: 'range', hfrom: '2026-09-01' })).toEqual({});
    expect(
      validateHistorySearch({ hwhen: 'range', hfrom: '2026-02-30', hto: '2026-03-01' }),
    ).toEqual({});
    expect(validateHistorySearch({ hwhen: 'forever' })).toEqual({});
  });

  it('round-trips a filter, defaults left out, other params kept', () => {
    const filter = filterOf({
      hwhat: 'access',
      hwhen: 'range',
      hfrom: '2026-09-01',
      hto: '2026-09-30',
      hwho: 'machine',
    });
    expect(filter).toEqual({
      what: 'access',
      when: 'range',
      from: '2026-09-01',
      to: '2026-09-30',
      who: 'machine',
    });
    expect(searchOfFilter(filter)).toEqual({
      hwhat: 'access',
      hwhen: 'range',
      hfrom: '2026-09-01',
      hto: '2026-09-30',
      hwho: 'machine',
    });
    expect(searchOfFilter(NO_FILTER)).toEqual({});
    expect(
      withFilter({ tab: 'names', hwhat: 'names', hwho: 'x' }, { ...NO_FILTER, when: 'season' }),
    ).toEqual({
      tab: 'names',
      hwhen: 'season',
    });
    expect(historyParamsOf({ hwhen: 'last30', hfrom: '2026-01-01' })).toEqual({ hwhen: 'last30' });
    // A range missing a day narrows nothing and writes nothing.
    expect(searchOfFilter({ ...NO_FILTER, when: 'range', from: '2026-09-01' })).toEqual({});
    expect(filterOf({ hwhen: 'nope' }).when).toBe('any');
  });

  it('knows a real calendar day', () => {
    expect(isCalendarDay('2028-02-29')).toBe(true);
    expect(isCalendarDay('2026-02-29')).toBe(false);
    expect(isCalendarDay('2026-9-1')).toBe(false);
    expect(isCalendarDay(20260901)).toBe(false);
  });
});

describe('what the server is asked', () => {
  it('is nothing for no filter, and each part when on', () => {
    expect(isFilterOn(NO_FILTER)).toBe(false);
    expect(isFilterOn({ ...NO_FILTER, when: 'range', from: '2026-09-01' })).toBe(false);
    expect(filterArgs(NO_FILTER, NOW, 'America/New_York')).toEqual({});
    expect(filterArgs({ ...NO_FILTER, what: 'hazards', who: 'abc' }, NOW, 'UTC')).toEqual({
      group: 'hazards',
      actor: 'abc',
    });
  });

  it('reads this season from the 1 July it began, and the last 30 days back from now', () => {
    expect(filterArgs({ ...NO_FILTER, when: 'season' }, NOW, 'UTC')).toEqual({
      from: Date.UTC(2026, 6, 1),
    });
    expect(filterArgs({ ...NO_FILTER, when: 'last30' }, NOW, 'UTC')).toEqual({
      from: NOW - 30 * 86_400_000,
    });
  });

  it('reads a range as whole days in the viewer’s zone, both included', () => {
    const args = filterArgs(
      { ...NO_FILTER, when: 'range', from: '2026-09-01', to: '2026-09-30' },
      NOW,
      'America/New_York',
    );
    // Midnight in New York (EDT, UTC−4) to the last instant before 1 Oct there.
    expect(args.from).toBe(Date.UTC(2026, 8, 1, 4));
    expect(args.to).toBe(Date.UTC(2026, 9, 1, 4) - 1);
  });
});

describe('the words', () => {
  it('sums up a closed filter in one line', () => {
    expect(filterSummary({ ...NO_FILTER, what: 'places', who: 'u1' }, 'Teagan Atwater')).toBe(
      'Places · by Teagan',
    );
    expect(filterSummary({ ...NO_FILTER, what: 'hazards', when: 'last30' }, null)).toBe(
      'Hazards · last 30 days',
    );
    expect(filterSummary({ ...NO_FILTER, when: 'season', who: 'machine' }, null)).toBe(
      'This season · by the machine',
    );
    expect(filterSummary({ ...NO_FILTER, who: 'u9' }, null)).toBe('By one staffer');
    expect(
      filterSummary({ ...NO_FILTER, when: 'range', from: '2026-09-01', to: '2026-09-30' }, null),
    ).toBe('1 Sep 2026 to 30 Sep 2026');
    expect(
      filterSummary({ ...NO_FILTER, when: 'range', from: '2026-09-01', to: '2026-09-01' }, null),
    ).toBe('1 Sep 2026');
  });

  it('says plainly what matched nothing', () => {
    expect(noMatchWords({ ...NO_FILTER, what: 'access', when: 'last30' }, 'this body', null)).toBe(
      'No Access changes in this body’s History in the last 30 days.',
    );
    expect(
      noMatchWords({ ...NO_FILTER, who: 'machine', when: 'season' }, 'this person', null),
    ).toBe('No changes in this person’s History by the machine this season.');
    expect(noMatchWords({ ...NO_FILTER, who: 'u1' }, 'this body', 'Sarah Lin')).toBe(
      'No changes in this body’s History by Sarah.',
    );
    expect(noMatchWords({ ...NO_FILTER, who: 'u1' }, 'this body', null)).toBe(
      'No changes in this body’s History by that staffer.',
    );
    expect(
      noMatchWords(
        { ...NO_FILTER, when: 'range', from: '2026-09-01', to: '2026-09-02' },
        'this body',
        null,
      ),
    ).toBe('No changes in this body’s History from 1 Sep 2026 to 2 Sep 2026.');
    expect(
      noMatchWords(
        { ...NO_FILTER, when: 'range', from: '2026-09-01', to: '2026-09-01' },
        'this body',
        null,
      ),
    ).toBe('No changes in this body’s History on 1 Sep 2026.');
  });

  it('heads a list with a count only when its read was whole', () => {
    expect(filteredHead({ shown: 31, capped: false, total: 31, filtered: false })).toBe(
      '31 changes',
    );
    expect(filteredHead({ shown: 1, capped: false, total: 1, filtered: false })).toBe('1 change');
    expect(filteredHead({ shown: 6, capped: false, total: 31, filtered: true })).toBe('6 of 31');
    // The whole wasn't counted: never "of" a guess.
    expect(filteredHead({ shown: 6, capped: false, total: null, filtered: true })).toBe(
      '6 changes',
    );
    expect(filteredHead({ shown: 50, capped: true, total: null, filtered: true })).toBe(
      'Latest 50',
    );
    expect(filteredHead({ shown: 0, capped: true, total: null, filtered: false })).toBeNull();
    expect(
      filteredHead({
        shown: 2,
        capped: false,
        total: 11,
        filtered: false,
        noun: ['action', 'actions'],
      }),
    ).toBe('2 actions');
    expect(shownWords(1200)).toBe('1,200 shown, newest first');
  });
});
