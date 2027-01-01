import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { feedSectionForTime, feedSectionRank, type LeftOutReport, type PostCardData } from './feed';
import { sanitizeFeedFilters } from './feedFilters';
import type { FilterGroup } from './filterGroups';
import {
  askLeftOut,
  cameUpEmpty,
  type GroupStops,
  type LatestRow,
  latestFeedGroups,
  latestFeedSections,
  leftOutItem,
  leftOutLine,
  noHomeLine,
  notLoadedLine,
  notLoadedPosts,
  onFilteredCard,
  openGroup,
  reportsIn,
  saysGroups,
  splitLeftOut,
  warningsInGroups,
} from './latestFeed';
import type { BodyResultData } from './weatherDiscovery';

const HOUR = 3_600_000;
// Late in the day where the test runs, so an age of some hours is *Today* in any zone.
const NOW = new Date(2026, 0, 20, 23, 30).getTime();

function post(id: string, ageHours: number, favorite = false): PostCardData {
  return {
    postId: id,
    latestSkateEndTime: NOW - ageHours * HOUR,
    isFavorite: favorite,
    reports: [{ reportId: `${id}-r`, isFavorite: favorite }],
  } as unknown as PostCardData;
}

function lake(id: string, ageHours: number, favorite = false): BodyResultData {
  return {
    waterBodyId: id,
    eventMs: NOW - ageHours * HOUR,
    isFavorite: favorite,
  } as unknown as BodyResultData;
}

const rowId = (row: LatestRow) => (row.kind === 'report' ? row.data.postId : row.data.waterBodyId);

function sections(input: Partial<Parameters<typeof latestFeedSections>[0]>) {
  return latestFeedSections({
    posts: [],
    favorites: [],
    bodies: [],
    exhausted: false,
    now: NOW,
    recommendedIds: new Set(),
    lift: true,
    ...input,
  }).map((s) => [s.key, s.items.map(rowId)] as const);
}

describe('latestFeedSections (D292)', () => {
  it('replays the seeded feed: each header once, favorites leading their own section', () => {
    const posts = [post('t1', 1), post('t2', 2, true), post('t3', 3), post('o1', 99 * 24)];
    const favorites = [post('t2', 2, true), post('o2', 128 * 24, true)];
    expect(sections({ posts, favorites, exhausted: true })).toEqual([
      ['today', ['t2', 't1', 't3']],
      ['older', ['o2', 'o1']],
    ]);
  });

  it('lifts a favorite from the up-front read before any page brings it', () => {
    // Page 1 ends inside Today; t9 is Today's too, but on page 2.
    const posts = [post('t1', 1), post('t2', 2)];
    expect(sections({ posts, favorites: [post('t9', 9, true)] })).toEqual([
      ['today', ['t9', 't1', 't2']],
    ]);
    // Page 2 brings it: no repeat, and Today's head hasn't moved.
    expect(
      sections({ posts: [...posts, post('t9', 9, true)], favorites: [post('t9', 9, true)] }),
    ).toEqual([['today', ['t9', 't1', 't2']]]);
  });

  it('holds back a favorite whose section the scroll hasn’t reached; exhausted reaches all', () => {
    const posts = [post('t1', 1)];
    const favorites = [post('old', 90 * 24, true)];
    expect(sections({ posts, favorites })).toEqual([['today', ['t1']]]);
    expect(sections({ posts, favorites, exhausted: true })).toEqual([
      ['today', ['t1']],
      ['older', ['old']],
    ]);
    // Before the first page, nothing is reached.
    expect(sections({ favorites })).toEqual([]);
  });

  it('keeps a favorite the up-front read didn’t name in its time slot, with its star', () => {
    // f was past the per-section cap: it pages in late, so lifting it could land it above the reader.
    const posts = [post('t1', 1), post('f', 2, true), post('t3', 3)];
    expect(sections({ posts, exhausted: true })).toEqual([['today', ['t1', 'f', 't3']]]);
  });

  it('holds the other lakes to the pages’ floor, not to a favorite admitted below it', () => {
    // Page 1 ends at 3h; F (20h) is admitted from the up-front read; lake B (10h) must still wait.
    const posts = [post('t1', 1), post('t3', 3)];
    expect(sections({ posts, favorites: [post('F', 20, true)], bodies: [lake('B', 10)] })).toEqual([
      ['today', ['F', 't1', 't3']],
    ]);
  });

  it('admits a favorite lake once its section is reached, ahead of the floor, and lifts it', () => {
    const posts = [post('t1', 1), post('t3', 3)];
    expect(sections({ posts, bodies: [lake('W', 10, true), lake('B', 12)] })).toEqual([
      ['today', ['W', 't1', 't3']],
    ]);
  });

  it('lifts nothing when lift is off: a list that promises newest first', () => {
    const posts = [post('t1', 1), post('t2', 2, true)];
    expect(sections({ posts, favorites: [post('t2', 2, true)], lift: false })).toEqual([
      ['today', ['t1', 't2']],
    ]);
  });

  it('doesn’t lift a Post whose only favorite member went to the recommended strip', () => {
    const mixed = {
      ...post('m', 10, true),
      reports: [
        { reportId: 'fav-r', isFavorite: true },
        { reportId: 'plain-r', isFavorite: false },
      ],
    } as unknown as PostCardData;
    const recommendedIds = new Set(['fav-r']);
    // Not paged in yet: it waits for its page rather than sit below the pages' floor.
    expect(
      sections({ posts: [post('t1', 1), post('t3', 3)], favorites: [mixed], recommendedIds }),
    ).toEqual([['today', ['t1', 't3']]]);
    // Paged in: in its time slot, not lifted.
    expect(
      sections({
        posts: [post('t1', 1), mixed, post('t12', 12)],
        favorites: [mixed],
        recommendedIds,
        exhausted: true,
      }),
    ).toEqual([['today', ['t1', 'm', 't12']]]);
  });

  it('property: headers once and ranked, every shown post kept, only up-front favorites lead', () => {
    const arbPost = fc.record({
      id: fc.integer({ min: 0, max: 40 }),
      age: fc.integer({ min: 0, max: 60 * 24 }),
      fav: fc.boolean(),
    });
    fc.assert(
      fc.property(
        fc.uniqueArray(arbPost, { selector: (p) => p.id, maxLength: 30 }),
        fc.integer({ min: 0, max: 30 }),
        fc.boolean(),
        fc.array(
          fc.record({
            id: fc.integer({ min: 0, max: 9 }),
            age: fc.integer({ min: 0, max: 60 * 24 }),
            fav: fc.boolean(),
          }),
          { maxLength: 8 },
        ),
        (all, cut, exhausted, lakeSpecs) => {
          const season = [...all]
            .sort((a, b) => a.age - b.age)
            .map((p) => post(String(p.id), p.age, p.fav));
          const posts = season.slice(0, cut);
          const favorites = season.filter((p, i) => p.isFavorite && i % 2 === 0);
          const bodies = [...new Map(lakeSpecs.map((l) => [l.id, l])).values()]
            .sort((a, b) => a.age - b.age)
            .map((l) => lake(`L${l.id}`, l.age, l.fav));
          const out = latestFeedSections({
            posts,
            favorites,
            bodies,
            exhausted,
            now: NOW,
            recommendedIds: new Set(),
            lift: true,
          });
          const keys = out.map((s) => s.key);
          expect(new Set(keys).size).toBe(keys.length);
          expect(keys.map((k) => feedSectionRank(k))).toEqual(
            keys.map((k) => feedSectionRank(k)).sort((a, b) => a - b),
          );
          const shown = out.flatMap((s) => s.items.map(rowId));
          expect(new Set(shown).size).toBe(shown.length);
          for (const p of posts) expect(shown).toContain(p.postId);
          const favIds = new Set(favorites.map((f) => f.postId));
          for (const section of out) {
            for (const item of section.items) {
              const t = item.kind === 'report' ? item.data.latestSkateEndTime : item.data.eventMs;
              expect(feedSectionForTime(t, NOW).key).toBe(section.key);
              // Only the up-front read adds Posts the pages haven't brought.
              if (item.kind === 'report' && !posts.includes(item.data)) {
                expect(favIds.has(item.data.postId)).toBe(true);
              }
            }
            // The lifted rows lead: once a row isn't lifted, none after it is.
            const lifted = section.items.map((item) =>
              item.kind === 'report' ? favIds.has(item.data.postId) : item.data.isFavorite,
            );
            const firstPlain = lifted.indexOf(false);
            if (firstPlain !== -1) expect(lifted.slice(firstPlain)).not.toContain(true);
          }
        },
      ),
    );
  });
});

it('lifts no more of a day than five, however the server’s windows fell across it (D292, D678)', () => {
  // Six in the morning: the server's newest 24 hours hold this morning and most of yesterday.
  const now = new Date(2027, 0, 16, 6).getTime();
  const at = (hoursAgo: number, favorite: boolean) => ({
    ...post(`${favorite ? 'f' : 'n'}${hoursAgo}`, 0, favorite),
    latestSkateEndTime: now - hoursAgo * HOUR,
  });
  const favorites = [7, 8, 9, 10, 11, 25, 26, 27].map((h) => at(h, true));
  const posts = [at(1, false), at(6.5, false), ...favorites];
  const sections = latestFeedSections({
    posts,
    favorites,
    bodies: [],
    exhausted: true,
    now,
    recommendedIds: new Set(),
    lift: true,
  });
  expect(sections.map((s) => [s.label, ...s.items.map(rowId)])).toEqual([
    ['Today', 'n1'],
    ['Yesterday', 'f7', 'f8', 'f9', 'f10', 'f11', 'n6.5', 'f25', 'f26', 'f27'],
  ]);
});

describe('what a thickness left out', () => {
  const at5 = { thicknessFloorCm: 12.7 };
  it('is asked for only under one, in a way an older server never reads', () => {
    expect(askLeftOut({ noSnow: true })).toEqual({ noSnow: true });
    expect(sanitizeFeedFilters(askLeftOut(at5))).toEqual(at5);
  });

  it('is added up over the pages, and never drawn as a post', () => {
    const [a, b] = [post('a', 1), post('b', 2)];
    const [x, y] = [{ reportId: 'x' }, { reportId: 'y' }];
    const pages = [a, leftOutItem([x]), b, leftOutItem([y])];
    expect(splitLeftOut(pages)).toEqual({ posts: [a, b], leftOut: [x, y] });
    const none = [a, b];
    expect(splitLeftOut(none)).toEqual({ posts: none, leftOut: [] });
    // The same list, so what waits on it isn't woken.
    expect(splitLeftOut(none).posts).toBe(none);
  });

  const thinIce = { underTwo: true, throughout: true, found: '1″' };
  const line = (
    warned: Partial<LeftOutReport>[],
    over: Partial<Parameters<typeof leftOutLine>[1]> = {},
  ) =>
    leftOutLine(
      warned.map((over, i) => ({ reportId: `out-${i}`, ...over })),
      {
        filters: at5,
        units: 'us',
        exhausted: true,
        listed: true,
        above: new Set(),
        ...over,
      },
    );

  it('is said with how many of them warn, and of what', () => {
    expect(line([{ thinIce }, { thinIce }, {}], { exhausted: false })).toBe(
      '3 more reports are left out so far: no reading in them is known to reach 5 in. 2 of them have a warning: thin ice.',
    );
    // A *Don't go* and somebody through the ice are left out by the same figure.
    expect(line([{ suitability: 'dont_go' }, { thinIce, wentThrough: true }, {}])).toMatch(
      /2 of them have a warning: someone through the ice, Don’t go and thin ice\.$/,
    );
    expect(line([{ thinIce }, {}])).toMatch(/1 of them has a warning: thin ice\.$/);
    expect(line([{ thinIce }, { thinIce }])).toMatch(/All of them have a warning: thin ice\.$/);
    expect(line([{ thinIce }])).toBe(
      '1 more report is left out: no reading in it is known to reach 5 in. It has a warning: thin ice.',
    );
    expect(line([{}, {}])).toMatch(/known to reach 5 in\.$/);
    expect(line([])).toBeNull();
    expect(line([{}], { filters: { thicknessFloorCm: 8 }, units: 'metric' })).toMatch(/8 cm\.$/);
  });

  it('is no *more* with nothing in the list, and never counts one a strip above shows', () => {
    expect(line([{}, {}], { listed: false })).toMatch(/^2 reports are left out:/);
    expect(line([{ wentThrough: true }, {}], { above: new Set(['out-0']) })).toBe(
      '1 more report is left out: no reading in it is known to reach 5 in.',
    );
    expect(line([{}], { above: new Set(['out-0']) })).toBeNull();
  });
});

describe('latestFeedGroups (D675)', () => {
  const filters = { thicknessFloorCm: 7.62 };
  const inGroup = (id: string, ageHours: number, group: FilterGroup, favorite = false) => {
    const p = post(id, ageHours, favorite);
    return { ...p, reports: p.reports.map((r) => ({ ...r, filterFit: { group } })) };
  };
  const loaded = (
    posts: PostCardData[],
    over: { bodies?: BodyResultData[]; exhausted?: boolean; recommendedIds?: Set<string> } = {},
  ) => ({ posts, bodies: [], exhausted: false, recommendedIds: new Set<string>(), ...over });
  const groups = (input: ReturnType<typeof loaded>, stops: GroupStops = {}) =>
    latestFeedGroups({ ...input, filters, units: 'us', stops });
  const drawn = (input: ReturnType<typeof loaded>, stops?: GroupStops) =>
    groups(input, stops).map((g) => g.rows.map(rowId));
  const held = (input: ReturnType<typeof loaded>, stops?: GroupStops) =>
    groups(input, stops).map((g) => g.held.map(rowId));

  const page1 = [
    inGroup('u1', 1, 'leavesOut'),
    inGroup('m1', 2, 'gives'),
    inGroup('s1', 3, 'someUnder'),
    inGroup('m2', 4, 'gives', true),
  ];
  const page2 = [inGroup('m3', 5, 'gives'), inGroup('u2', 6, 'leavesOut')];

  it('is for a list whose every report says its group, and for no other', () => {
    expect(saysGroups(page1)).toBe(true);
    expect(saysGroups([])).toBe(true);
    // The server from before groups, or one page of two that came from it.
    expect(saysGroups([post('old', 1)])).toBe(false);
    expect(saysGroups([...page1, post('old', 9)])).toBe(false);
  });

  it('says reports are from any distance only once one is there that a drive time would have left out', () => {
    expect(noHomeLine(page1)).toMatch(/so these are from any distance\.$/);
    // Favorites are let off the drive time by every server, so they say nothing of it.
    for (const list of [[], [post('mine', 1, true)]])
      expect(noHomeLine(list)).toBe('We can’t tell how far any lake is without one.');
    // A lake the weather matched is from any distance too.
    expect(noHomeLine([], [lake('far', 1)])).toMatch(/so these are from any distance\.$/);
    const mine = { ...lake('mine', 1), isFavorite: true };
    expect(noHomeLine([], [mine])).not.toMatch(/any distance/);
  });

  it('is one list for each heading, newest first, a favorite in its own time', () => {
    expect(groups(loaded(page1)).map((g) => g.label)).toEqual([
      'Every thickness given is 3 in or more',
      'Some readings are, or may be, under 3 in',
      'No thickness given',
    ]);
    expect(drawn(loaded(page1))).toEqual([['m1', 'm2'], ['s1'], ['u1']]);
  });

  it('keeps an empty group, so its heading never appears over what was read', () => {
    expect(drawn(loaded([inGroup('u1', 1, 'leavesOut')]))).toEqual([[], [], ['u1']]);
  });

  it('asking the last group for more puts nothing in the ones above it', () => {
    const stops = openGroup({}, 'leavesOut', loaded(page1));
    const both = loaded([...page1, ...page2]);
    expect(drawn(both, stops)).toEqual([['m1', 'm2'], ['s1'], ['u1', 'u2']]);
    expect(held(both, stops)).toEqual([['m3'], [], []]);
    // The first group's own foot lets them in, and the last stays where it is.
    const next = openGroup(stops, 'gives', both);
    expect(drawn(both, next)).toEqual([['m1', 'm2', 'm3'], ['s1'], ['u1', 'u2']]);
    expect(held(both, next).flat()).toEqual([]);
  });

  it('warns of what waits behind a group’s own foot, the first’s too, after what’s in view', () => {
    const warns = (p: PostCardData): PostCardData => ({
      ...p,
      reports: p.reports.map((r) => ({ ...r, suitability: 'dont_go' as const })),
    });
    const before = loaded([...page1, warns(inGroup('first', 4.5, 'gives'))]);
    // In the first group's own rows it's there to be read.
    expect(warningsInGroups(groups(before))).toBeNull();
    const stops = openGroup({}, 'leavesOut', before);
    const after = loaded([...before.posts, warns(inGroup('waits', 5, 'gives'))]);
    expect(held(after, stops)[0]).toEqual(['waits']);
    expect(warningsInGroups(groups(after, stops))).toMatchObject({
      count: 1,
      firstReportId: 'waits-r',
    });
    const both = loaded([...after.posts, warns(inGroup('shown', 6, 'leavesOut'))]);
    expect(warningsInGroups(groups(both, stops))).toMatchObject({
      count: 2,
      firstReportId: 'shown-r',
    });
  });

  it('lets in a report posted since, at the top, as the feed always has', () => {
    const stops = openGroup({}, 'leavesOut', loaded(page1));
    expect(drawn(loaded([inGroup('new', 0, 'gives'), ...page1]), stops)[0]).toEqual([
      'new',
      'm1',
      'm2',
    ]);
  });

  it('holds back a later page’s report of the very same time', () => {
    const stops = openGroup({}, 'leavesOut', loaded(page1));
    const both = loaded([...page1, inGroup('tie', 4, 'gives')]);
    expect(drawn(both, stops)[0]).toEqual(['m1', 'm2']);
    expect(held(both, stops)[0]).toEqual(['tie']);
  });

  it('puts a lake the weather matched with what gives no detail, and holds it the same way', () => {
    const bodies = [lake('W', 2), lake('late', 9)];
    expect(drawn(loaded(page1, { bodies }))).toEqual([['m1', 'm2'], ['s1'], ['u1', 'W']]);
    const stops = openGroup({}, 'gives', loaded(page1, { bodies }));
    const all = loaded([...page1, ...page2], { bodies, exhausted: true });
    expect(held(all, stops)[2]).toEqual(['u2', 'late']);
  });

  it('with no post loaded yet, draws only what was there', () => {
    const before = loaded([], { bodies: [lake('W', 2)] });
    const stops = openGroup({}, 'gives', before);
    expect(drawn(loaded([], { bodies: [lake('W', 2)] }), stops)[2]).toEqual(['W']);
  });

  it('leaves out what the strips above already show', () => {
    expect(drawn(loaded(page1, { recommendedIds: new Set(['m1-r']) }))[0]).toEqual(['m2']);
  });

  it('splits a post whose lakes are in two groups', () => {
    const two = {
      ...post('two', 1),
      reports: [
        { reportId: 'a', filterFit: { group: 'gives' } },
        { reportId: 'b', filterFit: { group: 'leavesOut' } },
      ],
    } as unknown as PostCardData;
    const [first, , last] = groups(loaded([two]));
    expect(reportsIn(first?.rows ?? []).map((r) => r.reportId)).toEqual(['a']);
    expect(reportsIn(last?.rows ?? []).map((r) => r.reportId)).toEqual(['b']);
  });

  it('property: nothing is lost, and only the group that asked ever grows, at its foot', () => {
    const arb = fc.array(
      fc.record({
        age: fc.integer({ min: 0, max: 12 }),
        group: fc.constantFrom<FilterGroup>('gives', 'someUnder', 'leavesOut'),
      }),
      { minLength: 1, maxLength: 30 },
    );
    const presses = fc.array(fc.constantFrom<FilterGroup>('gives', 'someUnder', 'leavesOut'), {
      maxLength: 6,
    });
    fc.assert(
      fc.property(arb, presses, (all, asks) => {
        const season = [...all]
          .sort((a, b) => a.age - b.age)
          .map((p, i) => inGroup(`p${i}`, p.age, p.group));
        let count = 5;
        let stops: GroupStops = {};
        let before = drawn(loaded(season.slice(0, count)));
        for (const key of asks) {
          const now = loaded(season.slice(0, count));
          const waiting = groups(now, stops).find((g) => g.key === key)?.held.length ?? 0;
          stops = openGroup(stops, key, now);
          if (waiting === 0) count += 5;
          const input = loaded(season.slice(0, count));
          const after = groups(input, stops);
          for (const [i, group] of after.entries()) {
            const was = before[i] ?? [];
            const is = group.rows.map(rowId);
            expect(is.slice(0, was.length)).toEqual(was);
            if (group.key !== key) expect(is).toEqual(was);
          }
          const everything = after.flatMap((g) => [...g.rows, ...g.held]).map(rowId);
          expect(everything.sort()).toEqual(
            season
              .slice(0, count)
              .map((p) => p.postId)
              .sort(),
          );
          before = after.map((g) => g.rows.map(rowId));
        }
      }),
    );
  });
});

describe('a post that came without its reports (D705)', () => {
  const bare = {
    ...post('big', 2),
    reports: [],
    notLoaded: { reportId: 'big-r', bodyName: 'Goose Pond', others: true },
  } as PostCardData;

  it('keeps its time slot in a list with no groups, whatever a strip over it shows', () => {
    const posts = [post('a', 1), bare, post('b', 3)];
    expect(sections({ posts, recommendedIds: new Set(['a-r']) })).toEqual([
      ['today', ['big', 'b']],
    ]);
  });

  it('is under no heading of a filter’s, and is found for the end of the list', () => {
    const gives = { ...post('a', 1) };
    gives.reports = gives.reports.map((r) => ({
      ...r,
      filterFit: { group: 'gives' },
    })) as PostCardData['reports'];
    const posts = [gives, bare];
    expect(saysGroups(posts)).toBe(true);
    const groups = latestFeedGroups({
      posts,
      bodies: [],
      exhausted: true,
      recommendedIds: new Set(),
      filters: { thicknessFloorCm: 7.62 },
      units: 'us',
      stops: {},
    });
    expect(groups.flatMap((g) => [...g.rows, ...g.held]).map(rowId)).toEqual(['a']);
    expect(notLoadedPosts(posts)).toEqual([bare]);
  });

  it('has no report on a card of the list, where a strip’s isn’t one either (D715)', () => {
    const posts = [post('a', 1), bare];
    expect(onFilteredCard('a-r', posts, new Set())).toBe(true);
    expect(onFilteredCard('a-r', posts, new Set(['a-r']))).toBe(false);
    expect(onFilteredCard('big-r', posts, new Set())).toBe(false);
    expect(onFilteredCard(undefined, posts, new Set())).toBe(false);
    expect(onFilteredCard(null, posts, new Set())).toBe(false);
  });

  it('is said over the list to be uncounted among the warnings, never to have none', () => {
    expect(notLoadedLine(0)).toBeNull();
    expect(notLoadedLine(1)).toBe(
      '1 post didn’t load here, so any warnings in it aren’t counted. It’s at the end of this list.',
    );
    expect(notLoadedLine(3)).toMatch(/^3 posts didn’t load here, so any warnings in them/);
  });
});

describe('cameUpEmpty', () => {
  const sought = { list: 'a', for: 'gives' as const, rows: 2 };
  const now = (rows: number | undefined, over: object = {}) => ({
    list: 'a',
    canLoadMore: true,
    rowsFor: () => rows,
    ...over,
  });

  it('is said of what asked, once its page is in with nothing for it and there is more to ask', () => {
    expect(cameUpEmpty(sought, now(2))).toBe('gives');
    expect(cameUpEmpty({ ...sought, for: 'list' }, now(2))).toBe('list');
    expect(cameUpEmpty(sought, now(3))).toBeUndefined();
  });

  it('isn’t said before anything was asked, while it’s coming, at the end, or of another list', () => {
    expect(cameUpEmpty(undefined, now(2))).toBeUndefined();
    expect(cameUpEmpty(sought, now(2, { canLoadMore: false }))).toBeUndefined();
    expect(cameUpEmpty(sought, now(2, { list: 'b' }))).toBeUndefined();
    // The list is in groups now, or isn't any more.
    expect(cameUpEmpty(sought, now(undefined))).toBeUndefined();
  });
});
