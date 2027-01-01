import {
  type BodyResultData,
  type FeedFilters,
  feedSectionForTime,
  type PostCardData,
} from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { dayLabel } from '../panels/panelTime';
import {
  answeredLabel,
  changedFilters,
  groupWanted,
  latestFeedState,
  latestSections,
  mapBannerLine,
  type OpenBountyRow,
  patchFilters,
  searchSummary,
} from './latestModel';
import { latestSearchSchema } from './latestSearch';

const HOUR = 3_600_000;
// Late in the day where the test runs, so an age of some hours is *Today* in any zone.
const NOW = new Date(2027, 0, 16, 23, 30).getTime();

function post(
  id: string,
  ageHours: number,
  reportIds = [`${id}-r`],
  isFavorite = false,
): PostCardData {
  const t = NOW - ageHours * HOUR;
  return {
    postId: id,
    latestSkateEndTime: t,
    isFavorite,
    reports: reportIds.map((reportId) => ({ reportId, skateEndTime: t, isFavorite })),
  } as unknown as PostCardData;
}

function body(id: string, ageHours: number, isFavorite = false): BodyResultData {
  return {
    waterBodyId: id,
    eventMs: NOW - ageHours * HOUR,
    isFavorite,
  } as unknown as BodyResultData;
}

const LIFT = { lift: true };

const rowId = (r: { kind: string; data: unknown }) =>
  r.kind === 'report' ? (r.data as PostCardData).postId : (r.data as BodyResultData).waterBodyId;

describe('latestSections', () => {
  it('property: a report is under *Today* or *Yesterday* when it says so once opened (D678)', () => {
    const instant = fc.integer({ min: Date.UTC(2026, 9, 1), max: Date.UTC(2027, 11, 1) });
    fc.assert(
      fc.property(instant, fc.integer({ min: 0, max: 72 * 60 }), (now, minutesAgo) => {
        const end = now - minutesAgo * 60_000;
        const heading = feedSectionForTime(end, now).label;
        const opened = dayLabel(end, now);
        const named = ['Today', 'Yesterday'];
        expect(named.includes(heading) ? heading : 'earlier').toBe(
          named.includes(opened) ? opened : 'earlier',
        );
      }),
    );
  });

  it('drops recommended reports, slots matched lakes in by time, and sections by recency', () => {
    const sections = latestSections(
      [post('a', 1), post('b', 30, ['b1', 'b2']), post('c', 100)],
      new Set(['a-r', 'b1']),
      [body('w1', 20), body('w2', 500)],
      false,
      NOW,
      LIFT,
    );
    expect(sections.map((s) => s.key)).toEqual(['today', 'yesterday', 'this-week']);
    const rows = sections.flatMap((s) => s.items);
    expect(rows.map((r) => (r.kind === 'report' ? r.data.postId : r.data.waterBodyId))).toEqual([
      'w1',
      'b',
      'c',
    ]);
    // The recommended member left the post; the other stayed.
    const b = rows[1];
    expect(b?.kind === 'report' && b.data.reports.map((r) => r.reportId)).toEqual(['b2']);
  });

  it('lets an older lake in once the pages are exhausted', () => {
    const rows = latestSections(
      [post('a', 1)],
      new Set(),
      [body('w', 500)],
      true,
      NOW,
      LIFT,
    ).flatMap((s) => s.items);
    expect(rows).toHaveLength(2);
  });

  it('lifts favorites to the top of their own section, never above a newer section (D292)', () => {
    // The seeded dev feed that read "Today / Older than a month / Today / Older than a month": the
    // server sends newest first, two of the viewer's favorites among them, one of them months old,
    // and the up-front read names both.
    const t2 = post('t2', 2, undefined, true);
    const o2 = post('o2', 128 * 24, undefined, true);
    const sections = latestSections(
      [post('t1', 1), t2, post('t3', 3), post('o1', 99 * 24), o2],
      new Set(),
      [body('w', 5, true)],
      true,
      NOW,
      { ...LIFT, favorites: [t2, o2] },
    );
    expect(sections.map((s) => s.key)).toEqual(['today', 'older']);
    expect(sections.map((s) => s.items.map(rowId))).toEqual([
      ['t2', 'w', 't1', 't3'],
      ['o2', 'o1'],
    ]);
  });

  it('puts a favorite the pages haven’t reached at the head of its section from the first draw (D292)', () => {
    // Page 1 ends inside Today; the up-front read knows a Today favorite page 2 would bring, and an
    // older one whose section the scroll hasn't reached.
    const page1 = [post('t1', 1), post('t2', 2)];
    const favorites = [post('t9', 9, undefined, true), post('o1', 99 * 24, undefined, true)];
    const first = latestSections(page1, new Set(), [], false, NOW, { ...LIFT, favorites });
    expect(first.map((s) => s.items.map(rowId))).toEqual([['t9', 't1', 't2']]);
    // Page 2 brings t9 itself and reaches Older: no repeat, and Today's head hasn't moved.
    const page2 = [...page1, post('t9', 9, undefined, true), post('o0', 98 * 24)];
    const second = latestSections(page2, new Set(), [], false, NOW, { ...LIFT, favorites });
    expect(second.map((s) => s.items.map(rowId))).toEqual([
      ['t9', 't1', 't2'],
      ['o1', 'o0'],
    ]);
  });

  it('keeps a search newest first: its result line says so (D292)', () => {
    const sections = latestSections(
      [post('t1', 1), post('t2', 2, undefined, true), post('o1', 99 * 24, undefined, true)],
      new Set(),
      [],
      true,
      NOW,
      { lift: false },
    );
    expect(sections.map((s) => s.items.map(rowId))).toEqual([['t1', 't2'], ['o1']]);
  });
});

describe('latestFeedState', () => {
  const base = {
    status: 'Exhausted' as const,
    rowCount: 0,
    filters: {} as FeedFilters,
    weatherAvailable: true,
    searching: false,
    skaterUnavailable: false,
  };
  const weather: FeedFilters = { weather: { thresholdF: 20, minNights: 3 } };

  it.each([
    [{ skaterUnavailable: true, rowCount: 3 }, 'skater-unavailable'],
    [{ status: 'LoadingFirstPage' }, 'loading'],
    [{ rowCount: 2 }, 'feed'],
    [{ searching: true, filters: weather }, 'search-empty'],
    [
      { searching: true, status: 'CanLoadMore', filters: { qualityFloor: 'good' } },
      'search-on-page',
    ],
    [{ searching: true, status: 'LoadingMore' }, 'search-on-page'],
    [{ filters: weather, weatherAvailable: false }, 'no-weather-data'],
    [{ filters: weather, weatherAvailable: undefined }, 'no-lake-match'],
    [{ filters: weather, status: 'CanLoadMore' }, 'no-lake-match'],
    [{ status: 'CanLoadMore', filters: { qualityFloor: 'good' } }, 'nothing-on-page'],
    [{ status: 'LoadingMore' }, 'nothing-on-page'],
    [{ filters: { noSnow: true } }, 'nothing-matches'],
    [{}, 'no-reports'],
  ] as const)('%o → %s', (over, state) => {
    expect(latestFeedState({ ...base, ...(over as object) })).toBe(state);
  });
});

describe('changedFilters', () => {
  it('names each control a change touched, once, never the value', () => {
    expect(
      changedFilters(
        { radiusMinutes: 30, iceTypes: ['black_ice'] },
        { radiusMinutes: 60, surfaceTags: ['glass'], onlyReports: true },
      ),
    ).toEqual(['drive_time', 'ice_type', 'weather_match']);
  });

  it('counts nothing for an unchanged row', () => {
    expect(changedFilters({ qualityFloor: 'good' }, { qualityFloor: 'good' })).toEqual([]);
    expect(changedFilters({ noSnow: true }, { noSnow: true })).toEqual([]);
  });

  it('counts the snow box as snow_cover, on and off, after the other controls', () => {
    expect(changedFilters({}, { noSnow: true })).toEqual(['snow_cover']);
    expect(changedFilters({ noSnow: true }, {})).toEqual(['snow_cover']);
    expect(changedFilters({ noSnow: true }, { qualityFloor: 'good' })).toEqual([
      'quality',
      'snow_cover',
    ]);
  });

  it('reports every control a clear-all turns off', () => {
    expect(
      changedFilters(
        {
          recencyHours: 24,
          thicknessFloorCm: 10,
          qualityFloor: 'great',
          weather: { thresholdF: 20, minNights: 3 },
        },
        {},
      ),
    ).toEqual(['posted', 'quality', 'thickness', 'weather_match']);
  });
});

describe('patchFilters', () => {
  it('sets a key, and drops it on undefined, never mutating', () => {
    const before: FeedFilters = { qualityFloor: 'good' };
    expect(patchFilters(before, 'recencyHours', 24)).toEqual({
      qualityFloor: 'good',
      recencyHours: 24,
    });
    expect(patchFilters(before, 'qualityFloor', undefined)).toEqual({});
    expect(before).toEqual({ qualityFloor: 'good' });
  });
});

describe('searchSummary', () => {
  it('counts only when no filter is on, and says when it is the closest hundred', () => {
    expect(
      searchSummary({ query: 'narrows', matched: 3, truncated: false, filtersOn: false }),
    ).toBe('3 reports mention “narrows”, newest first');
    expect(searchSummary({ query: 'x', matched: 1, truncated: false, filtersOn: false })).toBe(
      '1 report mentions “x”, newest first',
    );
    expect(searchSummary({ query: 'x', matched: 9, truncated: false, filtersOn: true })).toBe(
      'Reports that mention “x” under your filters, newest first',
    );
    expect(
      searchSummary({ query: 'x', matched: undefined, truncated: false, filtersOn: false }),
    ).toMatch(/^Reports that mention/);
    expect(searchSummary({ query: 'ice', matched: 100, truncated: true, filtersOn: false })).toBe(
      'Showing the closest 100 reports that mention “ice” — narrow the search',
    );
  });
});

describe('groupWanted', () => {
  const row = (over: Partial<OpenBountyRow>): OpenBountyRow => ({
    _id: 'b',
    waterBodyId: 'w1',
    waterBodyName: 'Mascoma Lake',
    requester: { displayName: 'Rob Tremblay' },
    fulfillingCount: 0,
    createdAt: 0,
    expiresAt: 0,
    ...over,
  });

  it('gathers asks by place, opening the first-asked, keeping the server order', () => {
    const groups = groupWanted(
      [
        row({
          _id: 'b2',
          subAreaName: 'Mascoma North',
          createdAt: 5,
          expiresAt: 50,
          requester: { displayName: 'Ana' },
        }),
        row({
          _id: 'b1',
          subAreaName: 'Mascoma North',
          createdAt: 1,
          expiresAt: 90,
          fulfillingCount: 1,
        }),
        row({ _id: 'b3', waterBodyId: 'w2', waterBodyName: 'Crystal Lake', createdAt: 2 }),
      ],
      5,
    );
    expect(groups).toEqual([
      {
        key: 'w1|Mascoma North',
        bountyId: 'b1',
        place: 'Mascoma North',
        lake: 'Mascoma Lake',
        count: 2,
        firstAsker: { displayName: 'Rob Tremblay' },
        expiresAt: 90,
        answered: 1,
      },
      expect.objectContaining({ bountyId: 'b3', place: 'Crystal Lake', lake: null, count: 1 }),
    ]);
    expect(groupWanted([row({})], 0)).toEqual([]);
  });

  it('never loses or invents an ask, and always opens the earliest in its place', () => {
    const arb = fc.array(
      fc.record({
        _id: fc.uuid(),
        waterBodyId: fc.constantFrom('w1', 'w2', 'w3'),
        sub: fc.option(fc.constantFrom('North', 'South'), { nil: undefined }),
        createdAt: fc.integer({ min: 0, max: 1e6 }),
        fulfillingCount: fc.nat(3),
      }),
    );
    fc.assert(
      fc.property(arb, (raw) => {
        const rows = raw.map((r) =>
          row({
            _id: r._id,
            waterBodyId: r.waterBodyId,
            ...(r.sub !== undefined ? { subAreaName: r.sub } : {}),
            createdAt: r.createdAt,
            fulfillingCount: r.fulfillingCount,
          }),
        );
        const groups = groupWanted(rows, Number.POSITIVE_INFINITY);
        expect(groups.reduce((n, g) => n + g.count, 0)).toBe(rows.length);
        expect(groups.reduce((n, g) => n + g.answered, 0)).toBe(
          rows.reduce((n, r) => n + r.fulfillingCount, 0),
        );
        for (const g of groups) {
          const members = rows.filter((r) => `${r.waterBodyId}|${r.subAreaName ?? ''}` === g.key);
          const earliest = Math.min(...members.map((r) => r.createdAt));
          expect(members.find((r) => r._id === g.bountyId)?.createdAt).toBe(earliest);
        }
      }),
    );
  });
});

describe('labels', () => {
  it('says how many reports already answer', () => {
    expect(answeredLabel(0)).toBe('No reports yet');
    expect(answeredLabel(1)).toBe('1 report so far');
    expect(answeredLabel(4)).toBe('4 reports so far');
  });
});

describe('latestSearchSchema', () => {
  it('keeps the transient view, and a bad link degrades to the plain feed', () => {
    expect(
      latestSearchSchema.parse({ report: 'r1', q: '  narrows ', skater: 'sb', view: 'map' }),
    ).toEqual({
      report: 'r1',
      q: 'narrows',
      skater: 'sb',
      view: 'map',
    });
    expect(latestSearchSchema.parse({ report: '', q: '   ', view: 'list', skater: 7 })).toEqual({
      report: undefined,
      q: undefined,
      skater: undefined,
      view: undefined,
    });
    expect(latestSearchSchema.parse({ q: 'x'.repeat(500) }).q).toHaveLength(200);
    // Filters never ride the URL (D242, Q3): an old filtered link drops them.
    expect(latestSearchSchema.parse({ qualityFloor: 'good' })).not.toHaveProperty('qualityFloor');
  });
});

describe('mapBannerLine', () => {
  it('says what the map is dimming by, in weather words only', () => {
    const asOf = Date.UTC(2027, 0, 15);
    expect(
      mapBannerLine(
        { weather: { thresholdF: 20, minNights: 3, noSnowSince: true }, radiusMinutes: 60 },
        asOf,
      ),
    ).toMatch(
      /^Showing lakes with 3\+ nights below 20°F, no snow since · within 60 min · as of Jan 1[45]$/,
    );
    expect(mapBannerLine({ weather: { thresholdF: 32, minNights: 1 } }, null)).toBe(
      'Showing lakes with 1+ night below 32°F',
    );
    expect(mapBannerLine({ radiusMinutes: 30 }, asOf)).toBe('Showing lakes within 30 min');
    expect(mapBannerLine({ qualityFloor: 'good' }, asOf)).toBe(
      'Every lake — no weather filter is on',
    );
  });
});
