import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  buildFeedCardView,
  buildPostCardView,
  type FeedCardData,
  favoriteReadWindows,
  favoriteWindowAt,
  feedSectionForTime,
  formatLocationLine,
  formatPlaceLabel,
  formatRelativeTime,
  groupFeedSections,
  omittedReportsLabel,
  type PostCardData,
  splitLocationLine,
} from './feed';
import { zonedParts } from './zonedTime';

const DAY = 24 * 60 * 60 * 1000;

describe('feedSectionForTime', () => {
  // Late in the day where the test runs, so the ages below are whole days in any zone.
  const now = new Date(2026, 0, 20, 23, 30).getTime();
  it('buckets by age relative to now', () => {
    expect(feedSectionForTime(now - 1000, now).key).toBe('today');
    expect(feedSectionForTime(now - 1.5 * DAY, now).key).toBe('yesterday');
    expect(feedSectionForTime(now - 4 * DAY, now).key).toBe('this-week');
    expect(feedSectionForTime(now - 15 * DAY, now).key).toBe('this-month');
    expect(feedSectionForTime(now - 90 * DAY, now).key).toBe('older');
  });

  const NEW_YORK = 'America/New_York';
  const keyAt = (t: string, at: string) =>
    feedSectionForTime(Date.parse(t), Date.parse(at), NEW_YORK).key;

  it('goes by the day on the calendar, not by 24 hours (D678)', () => {
    // Friday, 6:05 in the morning: Thursday's skates were yesterday's.
    const friday = '2027-01-01T06:05:00-05:00';
    expect(keyAt('2026-12-31T14:00:00-05:00', friday)).toBe('yesterday');
    expect(keyAt('2026-12-31T00:00:00-05:00', friday)).toBe('yesterday');
    expect(keyAt('2026-12-30T23:59:59-05:00', friday)).toBe('this-week');
    // Either side of midnight, a minute apart.
    const late = '2027-01-01T00:01:00-05:00';
    expect(keyAt('2027-01-01T00:00:00-05:00', late)).toBe('today');
    expect(keyAt('2026-12-31T23:59:59-05:00', late)).toBe('yesterday');
    // The day is the reader's: the same two instants are one day in Los Angeles.
    expect(
      feedSectionForTime(
        Date.parse('2026-12-31T23:59:59-05:00'),
        Date.parse(late),
        'America/Los_Angeles',
      ).key,
    ).toBe('today');
    // Six days back is this week, as far as a day is called by its name, and a seventh isn't.
    expect(keyAt('2026-12-26T00:00:00-05:00', friday)).toBe('this-week');
    expect(keyAt('2026-12-25T23:59:00-05:00', friday)).toBe('last-month');
  });

  it('says "this month" only of this month, on the calendar (D678)', () => {
    const labelAt = (t: string, at: string, zone = NEW_YORK) =>
      feedSectionForTime(Date.parse(t), Date.parse(at), zone).label;
    // January 1: the week comes first, then December is last month, and November older.
    const newYear = '2027-01-01T12:00:00-05:00';
    expect(labelAt('2026-12-27T12:00:00-05:00', newYear)).toBe('Earlier this week');
    expect(labelAt('2026-12-20T12:00:00-05:00', newYear)).toBe('Last month');
    expect(labelAt('2026-12-01T00:00:00-05:00', newYear)).toBe('Last month');
    expect(labelAt('2026-11-30T23:59:59-05:00', newYear)).toBe('Older than a month');
    // The 31st: the 1st is thirty days back and still this month.
    expect(labelAt('2027-01-01T00:00:00-05:00', '2027-01-31T12:00:00-05:00')).toBe(
      'Earlier this month',
    );
    // February is short: January 31 is 29 days before March 1, with all of February between.
    expect(labelAt('2027-01-31T12:00:00-05:00', '2027-03-01T12:00:00-05:00')).toBe(
      'Older than a month',
    );
    // Last January isn't this month.
    expect(labelAt('2026-01-20T12:00:00-05:00', '2027-01-20T12:00:00-05:00')).toBe(
      'Older than a month',
    );
    // The month is the reader's: one instant, still December in Los Angeles and January in New York.
    const turn = '2027-01-10T12:00:00-05:00';
    expect(labelAt('2027-01-01T01:00:00-05:00', turn)).toBe('Earlier this month');
    expect(labelAt('2027-01-01T01:00:00-05:00', turn, 'America/Los_Angeles')).toBe('Last month');
  });

  it('property: no heading is untrue of the date under it, and they run one way in time', () => {
    const order = ['today', 'yesterday', 'this-week', 'this-month', 'last-month', 'older'];
    const zone = fc.constantFrom(NEW_YORK, 'America/Los_Angeles', 'Pacific/Auckland', 'UTC');
    // Weighted to the days around a month's turn, and a year's.
    const at = fc.oneof(
      fc.integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2029, 0, 1) }),
      fc
        .tuple(fc.integer({ min: 0, max: 35 }), fc.integer({ min: -2 * DAY, max: 2 * DAY }))
        .map(([month, off]) => Date.UTC(2026, month, 1) + off),
    );
    const back = fc.integer({ min: 0, max: 100 * DAY });
    fc.assert(
      fc.property(at, back, back, zone, (now, a, b, timeZone) => {
        const t = now - a;
        const on = (ms: number) => {
          const p = zonedParts(ms, timeZone);
          return { month: p.year * 12 + p.month, day: Date.UTC(p.year, p.month - 1, p.day) / DAY };
        };
        const then = on(t);
        const today = on(now);
        const days = today.day - then.day;
        const months = today.month - then.month;
        const { key } = feedSectionForTime(t, now, timeZone);
        const isTrue: Record<typeof key, boolean> = {
          today: days === 0,
          yesterday: days === 1,
          'this-week': days >= 2 && days <= 6,
          'this-month': days >= 7 && months === 0,
          'last-month': days >= 7 && months === 1,
          // No date in the month before, nor any nearer than the shortest month.
          older: months >= 2 && days > 28,
        };
        expect(isTrue[key]).toBe(true);
        // The older of two is never under the newer one's heading or one above it.
        const other = feedSectionForTime(now - b, now, timeZone).key;
        expect(Math.sign(order.indexOf(key) - order.indexOf(other)) * Math.sign(a - b)).not.toBe(
          -1,
        );
      }),
      { numRuns: 500 },
    );
  });

  it('counts a day of 23 hours and one of 25 as a day', () => {
    // March 14, 2027: clocks go on. November 7: they go back.
    expect(keyAt('2027-03-14T00:10:00-05:00', '2027-03-15T00:05:00-04:00')).toBe('yesterday');
    expect(keyAt('2027-03-13T23:50:00-05:00', '2027-03-15T00:05:00-04:00')).toBe('this-week');
    expect(keyAt('2027-11-07T00:05:00-04:00', '2027-11-07T23:55:00-05:00')).toBe('today');
    expect(keyAt('2027-11-06T23:55:00-04:00', '2027-11-07T23:55:00-05:00')).toBe('yesterday');
    expect(keyAt('2027-11-07T00:05:00-04:00', '2027-11-08T23:55:00-05:00')).toBe('yesterday');
  });

  it('treats a future instant (clock skew) as today, never a negative bucket', () => {
    expect(feedSectionForTime(now + DAY, now).key).toBe('today');
  });

  it('carries a human label for the header', () => {
    expect(feedSectionForTime(now - 1000, now).label).toBe('Today');
    expect(feedSectionForTime(now - 90 * DAY, now).label).toBe('Older than a month');
  });
});

describe('groupFeedSections', () => {
  // Late in the day where the test runs, so the ages below are whole days in any zone.
  const now = new Date(2026, 0, 20, 23, 30).getTime();
  const never = () => false;
  type Row = { id: string; t: number; fav?: boolean };
  const time = (r: Row) => r.t;
  const fav = (r: Row) => r.fav === true;

  it('partitions a newest-first list into recency sections, order preserved', () => {
    const items: Row[] = [
      { id: 'a', t: now - 1000 },
      { id: 'b', t: now - 2000 },
      { id: 'c', t: now - 1.5 * DAY },
      { id: 'd', t: now - 60 * DAY },
    ];
    const sections = groupFeedSections(items, time, now, never);
    expect(sections.map((s) => s.key)).toEqual(['today', 'yesterday', 'older']);
    expect(sections.map((s) => s.label)).toEqual(['Today', 'Yesterday', 'Older than a month']);
    expect(sections[0]?.items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(sections[1]?.items.map((i) => i.id)).toEqual(['c']);
  });

  it('is empty for an empty list', () => {
    expect(groupFeedSections([], () => 0, now, never)).toEqual([]);
  });

  it('draws each header once, newest section first, even from an out-of-order list (D292)', () => {
    const items = [now - 1000, now - 60 * DAY, now - 1.5 * DAY, now - 2000];
    const sections = groupFeedSections(items, (t) => t, now, never);
    expect(sections.map((s) => s.key)).toEqual(['today', 'yesterday', 'older']);
    expect(sections[0]?.items).toEqual([now - 1000, now - 2000]);
  });

  it('leads each section with its favorites, newest first, and keeps the rest newest first', () => {
    // The page the server used to send: favorites hoisted over the whole page.
    const items: Row[] = [
      { id: 'fav-today', t: now - 3000, fav: true },
      { id: 'fav-old', t: now - 128 * DAY, fav: true },
      { id: 'today-1', t: now - 1000 },
      { id: 'today-2', t: now - 2000 },
      { id: 'old', t: now - 99 * DAY },
    ];
    const sections = groupFeedSections(items, time, now, fav);
    expect(sections.map((s) => s.key)).toEqual(['today', 'older']);
    expect(sections.map((s) => s.items.map((i) => i.id))).toEqual([
      ['fav-today', 'today-1', 'today-2'],
      ['fav-old', 'old'],
    ]);
  });

  it('keeps the input order of rows that tie on favorite and time', () => {
    const items: Row[] = [
      { id: 'x', t: now - 1000 },
      { id: 'y', t: now - 1000 },
      { id: 'z', t: now - 1000 },
    ];
    expect(groupFeedSections(items, time, now, never)[0]?.items.map((i) => i.id)).toEqual([
      'x',
      'y',
      'z',
    ]);
  });

  it('property: any order in, each key once, ranked, favorites leading, every row kept', () => {
    const rank = ['today', 'yesterday', 'this-week', 'this-month', 'last-month', 'older'];
    const row = fc.record({
      id: fc.uuid(),
      // Spans the future (clock skew) through well past a month.
      t: fc.integer({ min: now - 60 * DAY, max: now + DAY }),
      fav: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(row, { maxLength: 40 }), (items) => {
        const sections = groupFeedSections(items, time, now, fav);
        const keys = sections.map((s) => s.key);
        // Never "Today / Older / Today": each header at most once, newest section first.
        expect(new Set(keys).size).toBe(keys.length);
        expect([...keys].sort((a, b) => rank.indexOf(a) - rank.indexOf(b))).toEqual(keys);
        // Nothing dropped or duplicated, and every row sits under its own bucket.
        expect(
          sections
            .flatMap((s) => s.items.map((i) => i.id))
            .sort()
            .join(),
        ).toBe(
          items
            .map((i) => i.id)
            .sort()
            .join(),
        );
        for (const section of sections) {
          expect(section.items.length).toBeGreaterThan(0);
          for (const item of section.items) {
            expect(feedSectionForTime(item.t, now).key).toBe(section.key);
          }
          // Favorites first, then the rest; each group newest first.
          const favs = section.items.filter(fav);
          const rest = section.items.filter((i) => !fav(i));
          expect(section.items).toEqual([...favs, ...rest]);
          for (const group of [favs, rest]) {
            for (let i = 1; i < group.length; i++) {
              expect((group[i - 1] as Row).t).toBeGreaterThanOrEqual((group[i] as Row).t);
            }
          }
        }
      }),
    );
  });
});

it('property: the headings never change the order of a list that lifts nothing (D678)', () => {
  const now = Date.UTC(2026, 10, 2, 3);
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: now - 60 * DAY, max: now + DAY }), { maxLength: 40 }),
      (times) => {
        const sorted = [...times].sort((a, b) => b - a);
        const sections = groupFeedSections(
          times,
          (t) => t,
          now,
          () => false,
        );
        expect(sections.flatMap((s) => s.items)).toEqual(sorted);
      },
    ),
  );
});

describe('favoriteReadWindows', () => {
  const now = Date.UTC(2026, 0, 20, 12);
  it('property: every instant is in one window, and a newer one never in an older window', () => {
    const windows = favoriteReadWindows(now);
    const instant = fc.integer({ min: now - 90 * DAY, max: now + DAY });
    fc.assert(
      fc.property(instant, instant, (a, b) => {
        for (const t of [a, b]) {
          const holding = windows.flatMap((w, i) => (t >= w.startMs && t < w.endMs ? [i] : []));
          expect(holding).toEqual([favoriteWindowAt(t, windows)]);
        }
        if (a >= b)
          expect(favoriteWindowAt(a, windows)).toBeLessThanOrEqual(favoriteWindowAt(b, windows));
      }),
    );
  });

  it('runs newest first, open into the future and the past', () => {
    const windows = favoriteReadWindows(now);
    expect(windows).toHaveLength(5);
    expect(windows[0]?.endMs).toBe(Number.POSITIVE_INFINITY);
    expect(windows[4]?.startMs).toBe(Number.NEGATIVE_INFINITY);
  });
});

describe('formatPlaceLabel', () => {
  it('prefers the town, joined to the state', () => {
    expect(formatPlaceLabel({ town: 'Stowe', county: 'Lamoille County', state: 'VT' })).toBe(
      'Stowe, VT',
    );
  });

  it('falls back to the county when there is no town', () => {
    expect(formatPlaceLabel({ county: 'Chittenden County', state: 'VT' })).toBe(
      'Chittenden County, VT',
    );
  });

  it('falls back to the bare state when only a state resolved', () => {
    expect(formatPlaceLabel({ state: 'NY' })).toBe('NY');
  });

  it('returns null when nothing resolved (ocean / no-match)', () => {
    expect(formatPlaceLabel(undefined)).toBeNull();
    expect(formatPlaceLabel({})).toBeNull();
    expect(formatPlaceLabel({ town: '  ', state: '  ' })).toBeNull();
  });

  it('returns just the place name when a state is somehow absent', () => {
    expect(formatPlaceLabel({ town: 'Burlington' })).toBe('Burlington');
  });
});

describe('formatLocationLine', () => {
  const place = { town: 'Colchester', county: 'Chittenden County', state: 'VT' };

  it('puts the sub-area ahead of the body and the town — the A02 headline case', () => {
    expect(
      formatLocationLine({ subAreaName: 'Malletts Bay', bodyName: 'Lake Champlain', place }),
    ).toBe('Malletts Bay · Lake Champlain · Colchester, VT');
  });

  it('omits the sub-area segment for the overwhelming majority of bodies that have none', () => {
    expect(
      formatLocationLine({ bodyName: 'Lake Morey', place: { town: 'Fairlee', state: 'VT' } }),
    ).toBe('Lake Morey · Fairlee, VT');
  });

  it('omits the place segment when nothing resolved, without leaving a dangling separator', () => {
    expect(formatLocationLine({ subAreaName: 'Malletts Bay', bodyName: 'Lake Champlain' })).toBe(
      'Malletts Bay · Lake Champlain',
    );
    expect(formatLocationLine({ bodyName: 'Lake Champlain', place: {} })).toBe('Lake Champlain');
  });

  it('treats a whitespace-only sub-area name as absent', () => {
    expect(formatLocationLine({ subAreaName: '   ', bodyName: 'Lake Champlain' })).toBe(
      'Lake Champlain',
    );
  });

  it('lists every member bay of a two-bay skate, and the list outranks the single stamp (A09)', () => {
    expect(
      formatLocationLine({
        subAreaName: 'Malletts Bay',
        subAreaNames: ['Malletts Bay', 'Shelburne Bay'],
        bodyName: 'Lake Champlain',
        place,
      }),
    ).toBe('Malletts Bay & Shelburne Bay · Lake Champlain · Colchester, VT');
    // An empty or blank list falls back to the single stamp rather than to nothing.
    expect(
      formatLocationLine({
        subAreaName: 'Malletts Bay',
        subAreaNames: [' '],
        bodyName: 'Lake Champlain',
      }),
    ).toBe('Malletts Bay · Lake Champlain');
    // And the two-row split shares the same segment, so the heading is the whole list.
    expect(
      splitLocationLine({
        subAreaNames: ['Malletts Bay', 'Shelburne Bay'],
        bodyName: 'Lake Champlain',
      }).primary,
    ).toBe('Malletts Bay & Shelburne Bay');
  });
});

describe('splitLocationLine', () => {
  it('shares its segments with formatLocationLine — same order, same omissions', () => {
    const parts = {
      subAreaName: 'Malletts Bay',
      bodyName: 'Lake Champlain',
      place: { town: 'Colchester', state: 'VT' },
    };
    const { primary, secondary } = splitLocationLine(parts);
    expect([primary, secondary].filter(Boolean).join(' · ')).toBe(formatLocationLine(parts));
  });

  it('leaves the secondary row null when there is nothing coarser to say', () => {
    expect(splitLocationLine({ bodyName: 'Lake Morey' })).toEqual({
      primary: 'Lake Morey',
      secondary: null,
    });
  });
});

describe('formatRelativeTime', () => {
  const now = Date.UTC(2026, 0, 5, 12, 0);

  it('labels sub-minute, minute, hour, day, and week buckets', () => {
    expect(formatRelativeTime(now - 30_000, now)).toBe('just now');
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe('5m ago');
    expect(formatRelativeTime(now - 3 * 60 * 60_000, now)).toBe('3h ago');
    expect(formatRelativeTime(now - 2 * 24 * 60 * 60_000, now)).toBe('2d ago');
    expect(formatRelativeTime(now - 21 * 24 * 60 * 60_000, now)).toBe('3w ago');
  });

  it('reads a future instant (clock skew) as just now, never negative', () => {
    expect(formatRelativeTime(now + 10 * 60_000, now)).toBe('just now');
  });

  it('never produces a negative magnitude (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 400 * 24 * 60 * 60_000 }), (ageMs) => {
        const label = formatRelativeTime(now - ageMs, now);
        expect(label).not.toMatch(/-/);
      }),
    );
  });
});

const CARD: FeedCardData = {
  reportId: 'r1',
  waterBodyId: 'wb1',
  bodyName: 'Lake Champlain',
  place: { town: 'Burlington', county: 'Chittenden County', state: 'VT' },
  skateEndTime: Date.UTC(2026, 0, 5, 11, 0),
  skateStartTime: Date.UTC(2026, 0, 5, 9, 30),
  iceTypes: ['black_ice'],
  surfaceTags: ['glass', 'orange_peel'],
  skateQuality: 'great',
  photoThumbUrls: ['https://x/thumb1.jpg'],
  author: { displayName: 'Ada Skater', username: 'ada' },
  blocked: false,
};

describe('buildFeedCardView', () => {
  const now = Date.UTC(2026, 0, 5, 12, 0);

  it('shapes a full card: label, relative time, duration, quality, humanized chips', () => {
    const view = buildFeedCardView(CARD, now);
    expect(view.bodyName).toBe('Lake Champlain');
    expect(view.placeLabel).toBe('Burlington, VT');
    expect(view.relativeTime).toBe('1h ago');
    expect(view.durationLabel).toBe('1h 30m');
    expect(view.qualityLabel).toBe('Great');
    expect(view.chips).toEqual(['Black ice', 'Glass', 'Orange peel']);
    expect(view.photoThumbUrls).toEqual(['https://x/thumb1.jpg']);
    expect(view.author).toEqual({ displayName: 'Ada Skater', username: 'ada' });
    expect(view.blocked).toBe(false);
    expect(view.isFavorite).toBe(false); // defaults false when the server omits it
  });

  it('carries the A10 axes: suitability leads, the vantage only off the ice, the sighting (§12.1)', () => {
    const plain = buildFeedCardView(CARD, now);
    expect(plain.suitabilityLabel).toBeNull();
    expect(plain.vantageLabel).toBeNull();
    expect(plain.sightingLabels).toEqual([]);
    expect(plain.isDontGo).toBe(false);
    const onIce = buildFeedCardView({ ...CARD, observedFrom: 'on_ice' }, now);
    expect(onIce.vantageLabel).toBeNull(); // the default says nothing a reader needs
    const shore = buildFeedCardView(
      { ...CARD, suitability: 'dont_go', observedFrom: 'shore', sighting: 'open' },
      now,
    );
    expect(shore.suitabilityLabel).toBe("Don't go");
    expect(shore.isDontGo).toBe(true);
    expect(shore.vantageLabel).toBe('From shore');
    expect(shore.sightingLabels).toEqual(['Open water']);
    const located = buildFeedCardView(
      {
        ...CARD,
        observedFrom: 'on_ice',
        sightings: [
          { type: 'open', where: { sector: 'S' } },
          { type: 'frozen', where: { extent: 'large_areas' } },
        ],
      },
      now,
    );
    expect(located.sightingLabels).toEqual([
      'Open water, south end',
      'Frozen over, in large areas',
    ]);
    // All of it, where they said all of it (D695).
    const wholeLake = { type: 'open' as const, where: { extent: 'whole' as const } };
    expect(
      buildFeedCardView({ ...CARD, observedFrom: 'shore', sightings: [wholeLake] }, now)
        .sightingLabels,
    ).toEqual(['Open water, the whole lake']);
    // A bay the card has no name for is still a part of the lake, and two read as one line.
    const inBays = {
      ...CARD,
      observedFrom: 'on_ice' as const,
      sightings: [
        { type: 'frozen' as const, where: { subAreaId: 'bay1', sector: 'N' as const } },
        { type: 'frozen' as const, where: { subAreaId: 'bay2' } },
        { type: 'frozen' as const, where: { subAreaId: 'bay3' } },
      ],
    };
    const named = { ...inBays, bayNames: { bay1: 'North Bay' } };
    expect(buildFeedCardView(named, now).sightingLabels).toEqual([
      'Frozen over, north end of North Bay',
      'Frozen over, part of the lake',
    ]);
    expect(buildFeedCardView({ ...CARD, observedFrom: 'secondhand' }, now).vantageLabel).toBe(
      'Secondhand',
    );
  });

  it('carries the favorite flag through to the view (Phase 04)', () => {
    expect(buildFeedCardView({ ...CARD, isFavorite: true }, now).isFavorite).toBe(true);
  });

  it('splits the location into card rows, with and without a sub-area (A02)', () => {
    const plain = buildFeedCardView(CARD, now);
    expect(plain.locationPrimary).toBe('Lake Champlain');
    expect(plain.locationSecondary).toBe('Burlington, VT');

    // On a lake with named bays the bay becomes the heading — it's the name skaters use — and the
    // lake drops into the sub-line beside the town.
    const bay = buildFeedCardView({ ...CARD, subAreaName: 'Malletts Bay' }, now);
    expect(bay.locationPrimary).toBe('Malletts Bay');
    expect(bay.locationSecondary).toBe('Lake Champlain · Burlington, VT');
  });

  it('handles an end-only report with no place, quality, or photos', () => {
    const view = buildFeedCardView(
      {
        ...CARD,
        place: undefined,
        skateStartTime: undefined,
        skateQuality: undefined,
        iceTypes: [],
        surfaceTags: [],
        photoThumbUrls: [],
        blocked: true,
      },
      now,
    );
    expect(view.placeLabel).toBeNull();
    expect(view.durationLabel).toBeNull();
    expect(view.qualityLabel).toBeNull();
    expect(view.chips).toEqual([]);
    expect(view.photoThumbUrls).toEqual([]);
    expect(view.blocked).toBe(true);
  });
});

describe('the Hike-In chip on the feed card (A06d / D87)', () => {
  const base = {
    reportId: 'r1',
    waterBodyId: 'w1',
    bodyName: 'Test Pond',
    skateEndTime: Date.UTC(2027, 0, 10),
    iceTypes: [],
    surfaceTags: [],
    photoThumbUrls: [],
    author: { displayName: 'A', username: 'a' },
    blocked: false,
  };

  /**
   * The drive-time filter is what this corrects. A skater filtering to "within 60 minutes" is
   * filtering on *drive* time, and a hike-in lake inside that band is not the trip they think they
   * are being offered.
   */
  it('only hike_in chips — the other kinds are unremarkable', () => {
    expect(buildFeedCardView({ ...base, accessKind: 'hike_in' }, base.skateEndTime).isHikeIn).toBe(
      true,
    );
    for (const kind of ['drive_up', 'short_walk', undefined]) {
      expect(
        buildFeedCardView({ ...base, ...(kind ? { accessKind: kind } : {}) }, base.skateEndTime)
          .isHikeIn,
      ).toBe(false);
    }
  });
});

describe('buildPostCardView (A10 / D186)', () => {
  const now = Date.UTC(2026, 0, 5, 12, 0);
  const post = (over: Partial<PostCardData>): PostCardData => ({
    postId: 'p1',
    latestSkateEndTime: CARD.skateEndTime,
    author: CARD.author,
    blocked: false,
    isFavorite: false,
    reports: [CARD],
    omittedCount: 0,
    ...over,
  });

  it('a legacy Post — one Report, no words — draws no header: the card as it always was', () => {
    const view = buildPostCardView(post({}), now);
    expect(view.hasHeader).toBe(false);
    expect(view.title).toBeNull();
    expect(view.body).toBeNull();
    expect(view.reports).toHaveLength(1);
    expect(view.omittedLabel).toBeNull();
  });

  it('a title, prose, a second Report or an omitted one each earn the header', () => {
    expect(buildPostCardView(post({ title: 'Morey 1/5' }), now).hasHeader).toBe(true);
    expect(buildPostCardView(post({ body: 'Glass.' }), now).hasHeader).toBe(true);
    expect(buildPostCardView(post({ reports: [CARD, CARD] }), now).hasHeader).toBe(true);
    expect(buildPostCardView(post({ omittedCount: 1 }), now).hasHeader).toBe(true);
    const notLoaded = { reportId: 'r1', bodyName: 'Goose Pond', others: false };
    expect(buildPostCardView(post({ reports: [], notLoaded }), now).hasHeader).toBe(true);
  });

  it('the header time is the Post’s sort key, and the omitted line counts lakes honestly', () => {
    const view = buildPostCardView(
      post({ latestSkateEndTime: now - 2 * 60 * 60 * 1000, omittedCount: 2 }),
      now,
    );
    expect(view.relativeTime).toBe('2h ago');
    expect(view.omittedLabel).toBe('2 more lakes outside your filters');
    expect(omittedReportsLabel(1)).toBe('1 more lake outside your filters');
    expect(omittedReportsLabel(0)).toBeNull();
  });
});
