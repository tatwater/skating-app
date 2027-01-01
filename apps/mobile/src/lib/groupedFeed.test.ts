import { type LatestGroup, latestFeedGroups, type PostCardData } from '@skating/core';
import { describe, expect, it } from 'vitest';
import {
  type GroupedItem,
  type GroupPaging,
  groupedItems,
  moreOfGroup,
  readingBegan,
  topLine,
} from './groupedFeed';

const FILTERS = { thicknessFloorCm: 3 * 2.54 };
/** One report, `hours` old, as the server tags it. */
const post = (id: string, hours: number, groups: string[], over: object = {}): PostCardData =>
  ({
    postId: id,
    latestSkateEndTime: 1_000 * 3_600_000 - hours * 3_600_000,
    reports: groups.map((group, i) => ({ reportId: `${id}-${i}`, filterFit: { group }, ...over })),
  }) as unknown as PostCardData;
const loaded = (posts: PostCardData[], exhausted = false) => ({
  posts,
  bodies: [],
  exhausted,
  recommendedIds: new Set<string>(),
});
const grouped = (posts: PostCardData[], stops = {}, exhausted = false): LatestGroup[] =>
  latestFeedGroups({ ...loaded(posts, exhausted), filters: FILTERS, units: 'us', stops });
const OPEN: GroupPaging = { canLoadMore: true, loadingMore: false, asked: undefined };
const DONE: GroupPaging = { ...OPEN, canLoadMore: false };

describe('groupedItems (D675)', () => {
  const posts = [post('quiet', 0, ['leavesOut']), post('thick', 1, ['gives'])];

  it('puts each group under its heading, in order, with its own foot', () => {
    expect(groupedItems(grouped(posts), OPEN).map((i) => ('key' in i ? i.key : i.kind))).toEqual([
      'header:gives',
      'gives:thick',
      'more:gives',
      'header:someUnder',
      'none:someUnder',
      'more:someUnder',
      'header:leavesOut',
      'leavesOut:quiet',
      'more:leavesOut',
    ]);
  });

  it('says at a group’s foot that the page it asked for had nothing for it', () => {
    const feet = (paging: GroupPaging, stops = {}) =>
      groupedItems(grouped(posts, stops), paging).flatMap((i) =>
        i.kind === 'more' ? [i.label] : [],
      );
    const NONE = 'No more found. Look further back';
    expect(feet({ ...OPEN, noneFor: 'someUnder' })).toEqual(['Load more', NONE, 'Load more']);
    expect(feet({ ...OPEN, noneFor: 'list' })).toEqual(['Load more', 'Load more', 'Load more']);
    const loading = { canLoadMore: false, loadingMore: true, asked: 'someUnder' as const };
    expect(feet(loading)[1]).toBe('Loading…');
  });

  it('has no foot, and a plain None, once everything is in', () => {
    const items = groupedItems(grouped(posts, {}, true), DONE);
    expect(items.some((i) => i.kind === 'more')).toBe(false);
    expect(items.find((i) => i.kind === 'none')).toMatchObject({ line: 'None.' });
  });

  it('keeps each foot’s row once the last page is in, so nothing over what was read gets shorter', () => {
    const before = groupedItems(grouped(posts), { ...OPEN, asked: 'leavesOut' });
    const after = groupedItems(grouped(posts, {}, true), { ...DONE, asked: 'leavesOut' });
    const keys = (items: GroupedItem[]) => items.map((i) => ('key' in i ? i.key : i.kind));
    expect(keys(after)).toEqual(keys(before));
    expect(after.flatMap((i) => (i.kind === 'more' ? [[i.label, i.end, i.disabled]] : []))).toEqual(
      [
        ['That’s all of these', true, true],
        // *None.* has said it.
        ['', true, true],
        ['That’s all of these', true, true],
      ],
    );
  });

  it('keeps the line over the list as it was while the reader is further down', () => {
    const warned = [...posts, post('warned', 2, ['leavesOut'], { suitability: 'dont_go' })];
    const first = (kept?: string | null) => groupedItems(grouped(warned), OPEN, kept)[0]?.kind;
    expect(first()).toBe('warned');
    expect(first(null)).toBe('header');
    expect(groupedItems(grouped(posts), OPEN, 'As it was.')[0]).toMatchObject({
      line: 'As it was.',
    });
    expect(topLine(grouped(posts))).toBeNull();
  });

  it('ends with the posts that came without their reports, and says over the list that there are some', () => {
    const bare = {
      ...post('big', 3, []),
      notLoaded: { reportId: 'r9', bodyName: 'Goose Pond', others: true },
    };
    const groups = grouped([...posts, bare]);
    const top = topLine(groups, null, '1 post didn’t load here.');
    const items = groupedItems(groups, OPEN, top, [bare]);
    expect(items[0]).toMatchObject({ kind: 'warned', line: '1 post didn’t load here.' });
    expect(items.slice(-2)).toEqual([
      { kind: 'header', key: 'header:not-loaded', label: 'Didn’t load here' },
      { kind: 'card', key: 'not-loaded:big', data: bare },
    ]);
    // It alone is a list, and not an empty one.
    expect(groupedItems(grouped([bare]), OPEN, null, [bare]).length).toBeGreaterThan(0);
    expect(groupedItems(grouped([]), OPEN, null)).toEqual([]);
  });

  it('says what the thickness left out after the warnings, over an empty list too', () => {
    const LEFT = '2 more reports are left out.';
    const warned = [...posts, post('warned', 2, ['leavesOut'], { suitability: 'dont_go' })];
    expect(topLine(grouped(posts), LEFT)).toBe(LEFT);
    expect(topLine(grouped(warned), LEFT)).toBe(
      '1 report further down has a warning: Don’t go. 2 more reports are left out.',
    );
    const items = groupedItems(grouped([]), OPEN, topLine(grouped([]), LEFT));
    expect(items.slice(0, 3).map((i) => i.kind)).toEqual(['warned', 'header', 'none']);
  });

  it('says nothing when nothing matched, and leaves that to the list', () => {
    expect(groupedItems(grouped([]), OPEN)).toEqual([]);
  });

  it('gives a post whose lakes are in two groups a row, and a key, in each', () => {
    const items = groupedItems(grouped([post('both', 0, ['gives', 'leavesOut'])]), OPEN);
    expect(items.flatMap((i) => (i.kind === 'card' ? [i.key] : []))).toEqual([
      'gives:both',
      'leavesOut:both',
    ]);
  });

  it('puts a lake the weather matched with what gives no thickness', () => {
    const lake = { waterBodyId: 'pond', eventMs: 1_000 * 3_600_000 } as never;
    const groups = latestFeedGroups({
      ...loaded(posts, true),
      bodies: [lake],
      filters: FILTERS,
      units: 'us',
      stops: {},
    });
    const kinds = groupedItems(groups, DONE).map((i) => i.kind);
    expect(kinds.lastIndexOf('header')).toBeLessThan(kinds.indexOf('body'));
  });

  it('leads with what the later groups warn of', () => {
    const warned = [...posts, post('warned', 2, ['leavesOut'], { suitability: 'dont_go' })];
    expect(groupedItems(grouped(warned), OPEN)[0]).toEqual({
      kind: 'warned',
      key: 'warned',
      line: '1 report further down has a warning: Don’t go.',
    });
  });

  it('marks the group that asked as loading, and holds the others’ feet meanwhile', () => {
    const feet = groupedItems(grouped(posts), {
      canLoadMore: false,
      loadingMore: true,
      asked: 'leavesOut',
    }).flatMap((i) => (i.kind === 'more' ? [[i.spoken, i.loading, i.disabled]] : []));
    expect(feet).toEqual([
      ['Load more: Every thickness given is 3 in or more', false, true],
      ['Load more: Some readings are, or may be, under 3 in', false, true],
      ['Loading: No thickness given', true, true],
    ]);
  });
});

it('holds a foot with something waiting too while another group’s page is on its way', () => {
  const first = [post('thick', 0, ['gives']), post('quiet', 1, ['leavesOut'])];
  const stops = moreOfGroup(grouped(first), 'leavesOut', {}, loaded(first)).stops;
  const both = [...first, post('thick two', 2, ['gives'])];
  const feet = groupedItems(grouped(both, stops), {
    canLoadMore: false,
    loadingMore: true,
    asked: 'leavesOut',
  }).flatMap((i) => (i.kind === 'more' ? [[i.label, i.disabled]] : []));
  expect(feet).toEqual([
    ['Show 1 more', true],
    ['Load more', true],
    ['Loading…', true],
  ]);
});

describe('readingBegan (D675)', () => {
  const first = [post('thick', 0, ['gives']), post('quiet', 1, ['leavesOut'])];
  const loading: GroupPaging = { canLoadMore: false, loadingMore: true, asked: undefined };

  it('makes a page no group asked for the last group’s, so it puts nothing in above the reader', () => {
    const began = readingBegan(grouped(first), loading, loaded(first));
    expect(began?.last).toBe('leavesOut');
    const both = [...first, post('thick two', 2, ['gives']), post('quiet two', 3, ['leavesOut'])];
    expect(grouped(both, began?.stops).map((g) => [g.rows.length, g.held.length])).toEqual([
      [1, 1],
      [0, 0],
      [2, 0],
    ]);
  });

  it('has nothing to do with no page on its way, one a group asked for, or a list not in groups', () => {
    expect(readingBegan(grouped(first), OPEN, loaded(first))).toBeNull();
    expect(readingBegan(grouped(first), { ...loading, asked: 'gives' }, loaded(first))).toBeNull();
    expect(readingBegan([], loading, loaded(first))).toBeNull();
  });
});

describe('moreOfGroup (D675)', () => {
  const first = [post('thick', 0, ['gives']), post('quiet', 1, ['leavesOut'])];
  const both = [...first, post('thick two', 2, ['gives']), post('quiet two', 3, ['leavesOut'])];

  it('reads a page for a group with nothing waiting, and only lets in what waits otherwise', () => {
    const last = moreOfGroup(grouped(first), 'leavesOut', {}, loaded(first));
    expect(last.loadPage).toBe(true);
    const after = grouped(both, last.stops);
    const feet = groupedItems(after, OPEN).flatMap((i) => (i.kind === 'more' ? [i.label] : []));
    expect(feet).toEqual(['Show 1 more', 'Load more', 'Load more']);

    const top = moreOfGroup(after, 'gives', last.stops, loaded(both));
    expect(top.loadPage).toBe(false);
    expect(grouped(both, top.stops).map((g) => [g.rows.length, g.held.length])).toEqual([
      [2, 0],
      [0, 0],
      [2, 0],
    ]);
  });
});
