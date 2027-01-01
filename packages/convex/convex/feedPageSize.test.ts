/**
 * Latest with posts of very many reports on one page (D705): a page too heavy to read is sent back to be split,
 * a search's page ends sooner, and one post can come without its reports.
 */
import { FEED_PAGE_MAX_READS, POST_MAX_PHOTOS } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { profileFor } from './limits.testing';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const T0 = Date.UTC(2027, 0, 12, 15);
const READER = { subject: 'reader' };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => vi.useRealTimers());

const world = () => convexTest(schema, modules);
type T = ReturnType<typeof world>;

async function seedLake(t: T, name: string, extra: Partial<Doc<'waterBodies'>> = {}) {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      source: 'osm',
      name,
      searchText: name,
      type: 'lakePond',
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [0, 1],
            [1, 1],
            [1, 0],
            [0, 0],
          ],
        ],
      },
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      centroid: { lat: 0.5, lng: 0.5 },
      interiorPoint: { lat: 0.5, lng: 0.5 },
      dedupStatus: 'clean',
      createdAt: T0,
      ...extra,
    }),
  );
}

/** `n` posts, newest first, each counting `photos` photos and one report a lake. */
async function seedPosts(
  t: T,
  n: number,
  {
    photos = 0,
    lakes,
    hidden = [],
  }: { photos?: number; lakes: Id<'waterBodies'>[]; hidden?: number[] },
) {
  const authorId = await profileFor(t, 'author');
  return t.run(async (ctx) => {
    const blob = await ctx.storage.store(new Blob(['x']));
    const photo = await ctx.db.insert('photos', {
      moderationStatus: 'visible',
      storageId: blob,
      thumbStorageId: blob,
      uploaderId: authorId,
      placeOnMap: false,
      createdAt: T0,
    });
    const ids: Id<'posts'>[] = [];
    for (let i = 0; i < n; i++) {
      const at = T0 - (i + 1) * 60_000;
      const postId = await ctx.db.insert('posts', {
        authorId,
        title: `Pond day ${i}`,
        body: 'Went around them all.',
        searchText: `pond day ${i}`,
        reportIds: [],
        photoIds: [],
        latestSkateEndTime: at,
        moderationStatus: 'visible',
        createdAt: at,
        updatedAt: at,
      });
      const reportIds: Id<'reports'>[] = [];
      for (const [k, waterBodyId] of lakes.entries()) {
        reportIds.push(
          await ctx.db.insert('reports', {
            authorId,
            waterBodyId,
            postId,
            point: { lat: 0.5, lng: 0.5 },
            skateEndTime: at,
            reportTime: at,
            source: 'native',
            iceTypes: [],
            surfaceTags: [],
            photoIds: [],
            hazardIdsCreated: [],
            moderationStatus: hidden.includes(k) ? 'hidden' : 'visible',
            createdAt: at,
            updatedAt: at,
          }),
        );
      }
      await ctx.db.patch(postId, {
        reportIds,
        photoIds: Array.from({ length: photos }, () => photo),
      });
      ids.push(postId);
    }
    return ids;
  });
}

/** What paging adds to a page, which one of the answer's shapes leaves out of its type. */
const paging = (sent: object) =>
  sent as { pageStatus?: string | null; splitCursor?: string | null };

const HEAVY = { photos: POST_MAX_PHOTOS };
const overfull = Math.ceil(FEED_PAGE_MAX_READS / POST_MAX_PHOTOS) + 1;

describe('a page of Latest that holds too much', () => {
  test('goes back to be split, with no card built, where there is a place to split at', async () => {
    const t = world();
    const lakes = [await seedLake(t, 'Mascoma Lake')];
    await seedPosts(t, overfull, { ...HEAVY, lakes });
    // `maximumRowsRead` at the page's own length is what makes the harness give a place, as the server does.
    const sent = await t.withIdentity(READER).query(api.posts.listFeed, {
      paginationOpts: { numItems: 20, cursor: null, maximumRowsRead: overfull },
    });
    expect(sent.page).toEqual([]);
    expect(paging(sent).pageStatus).toBe('SplitRequired');
    expect(sent.isPastSeason).toBe(false);
    // The first part, as a client's own paging asks for it: the posts, whole.
    const part = await t.withIdentity(READER).query(api.posts.listFeed, {
      paginationOpts: { numItems: 20, cursor: null, endCursor: paging(sent).splitCursor as string },
    });
    expect(part.page.length).toBeGreaterThan(0);
    expect(part.page.every((p) => p.reports.length === 1)).toBe(true);
  });

  test('is read whole where there is none: sent back, a client would wait on it for good', async () => {
    const t = world();
    const lakes = [await seedLake(t, 'Mascoma Lake')];
    await seedPosts(t, overfull, { ...HEAVY, lakes });
    const sent = await t.withIdentity(READER).query(api.posts.listFeed, {
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(paging(sent).splitCursor ?? null).toBeNull();
    expect(sent.page).toHaveLength(overfull);
  });

  test('of a search ends sooner, and the next starts where it ended', async () => {
    const t = world();
    const lakes = [await seedLake(t, 'Mascoma Lake')];
    const ids = await seedPosts(t, overfull, { ...HEAVY, lakes });
    const as = t.withIdentity(READER);
    const first = await as.query(api.posts.searchFeed, {
      query: 'pond',
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(first.page.length).toBeLessThan(overfull);
    expect(first.isDone).toBe(false);
    const next = await as.query(api.posts.searchFeed, {
      query: 'pond',
      paginationOpts: { numItems: 20, cursor: first.continueCursor },
    });
    expect([...first.page, ...next.page].map((p) => p.postId)).toEqual(ids);
    expect(next.isDone).toBe(true);
  });

  test('of a profile stops at what one read can carry', async () => {
    const t = world();
    const lakes = [await seedLake(t, 'Mascoma Lake')];
    await seedPosts(t, overfull, { ...HEAVY, lakes });
    const profile = await t
      .withIdentity(READER)
      .query(api.profiles.getPublicProfile, { username: 'author' });
    if (profile === null || profile.private) throw new Error('no profile');
    expect(profile.posts.length).toBeGreaterThan(0);
    expect(profile.posts.length).toBeLessThan(overfull);
  });
});

describe('a post without its reports', () => {
  const plain = { plain: true, paginationOpts: { numItems: 1, cursor: null } };

  test('has its words, its author, and the first report a reader may open', async () => {
    const t = world();
    const gone = await seedLake(t, 'Gone Pond', { removedAt: T0 });
    const lakes = [
      await seedLake(t, 'Hidden Pond'),
      gone,
      await seedLake(t, 'Goose Pond'),
      await seedLake(t, 'Mascoma Lake'),
    ];
    const [postId] = await seedPosts(t, 1, { lakes, hidden: [0] });
    const post = await t.run((ctx) => ctx.db.get(postId as Id<'posts'>));
    const feed = await t.withIdentity(READER).query(api.posts.listFeed, plain);
    expect(feed.page).toEqual([
      expect.objectContaining({
        title: 'Pond day 0',
        body: 'Went around them all.',
        author: expect.objectContaining({ username: 'author' }),
        reports: [],
        omittedCount: 0,
        notLoaded: { reportId: post?.reportIds[2], bodyName: 'Goose Pond', others: true },
      }),
    ]);
    const found = await t
      .withIdentity(READER)
      .query(api.posts.searchFeed, { query: 'pond', ...plain });
    expect(found.page).toEqual(feed.page);
  });

  test('says “Blocked” to whoever did the blocking, and to nobody else, as a whole one does', async () => {
    const t = world();
    await seedPosts(t, 1, { lakes: [await seedLake(t, 'Goose Pond')] });
    const [author, reader] = [await profileFor(t, 'author'), await profileFor(t, 'reader')];
    const whole = { paginationOpts: plain.paginationOpts };
    for (const [blockerId, blockedId, says] of [
      [reader, author, true],
      [author, reader, false],
    ] as const) {
      const id = await t.run((ctx) =>
        ctx.db.insert('blocks', { blockerId, blockedId, createdAt: T0 }),
      );
      for (const how of [plain, whole]) {
        const feed = await t.withIdentity(READER).query(api.posts.listFeed, how);
        expect(feed.page.map((p) => p.blocked)).toEqual([says]);
      }
      await t.run((ctx) => ctx.db.delete(id));
    }
  });

  test('says there are others only where a reader could open one', async () => {
    const t = world();
    const lakes = [await seedLake(t, 'Goose Pond'), await seedLake(t, 'Hidden Pond')];
    await seedPosts(t, 1, { lakes, hidden: [1] });
    const feed = await t.withIdentity(READER).query(api.posts.listFeed, plain);
    expect(feed.page[0]?.notLoaded).toMatchObject({ bodyName: 'Goose Pond', others: false });
  });

  test('comes alone: one posted since, in the same page, is whole', async () => {
    const t = world();
    const lakes = [await seedLake(t, 'Goose Pond')];
    const [newer, older] = await seedPosts(t, 2, { lakes });
    const as = t.withIdentity(READER);
    const first = await as.query(api.posts.listFeed, {
      paginationOpts: { numItems: 2, cursor: null },
    });
    for (const sent of [
      await as.query(api.posts.listFeed, {
        plain: true,
        paginationOpts: { numItems: 1, cursor: null, endCursor: first.continueCursor },
      }),
      await as.query(api.posts.searchFeed, {
        query: 'pond',
        plain: true,
        paginationOpts: { numItems: 2, cursor: null },
      }),
    ])
      expect(sent.page.map((p) => [p.postId, p.reports.length, p.notLoaded !== undefined])).toEqual(
        [
          [newer, 1, false],
          [older, 0, true],
        ],
      );
  });

  test('isn’t there where the post would show nothing', async () => {
    const t = world();
    await seedPosts(t, 1, { lakes: [await seedLake(t, 'Hidden Pond')], hidden: [0] });
    expect((await t.withIdentity(READER).query(api.posts.listFeed, plain)).page).toEqual([]);
  });

  test('is never what an ordinary page holds', async () => {
    const t = world();
    await seedPosts(t, 2, { lakes: [await seedLake(t, 'Goose Pond')] });
    const feed = await t
      .withIdentity(READER)
      .query(api.posts.listFeed, { paginationOpts: { numItems: 20, cursor: null } });
    expect(feed.page).toHaveLength(2);
    expect(feed.page.every((p) => p.notLoaded === undefined)).toBe(true);
  });
});
