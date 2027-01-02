import { CARD_COUNT_CAP } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { LAUNCH_LANDMARKS_READ, launchNameOf } from './lib/putInNames';
import schema from './schema';

/** A signed-in caller with no profile: what an anonymous read meant before reads were gated (B07-2). */
const READER = { subject: 'reader' };

const modules = import.meta.glob('./**/*.*s');

const T0 = Date.UTC(2026, 0, 10, 15);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0 + 60_000);
});
afterEach(() => vi.useRealTimers());

type T = ReturnType<typeof convexTest>;

async function seedUser(t: T, subject: string, extra: Partial<Doc<'profiles'>> = {}) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: {
        activityDetected: true,
        bountyRequest: true,
        hazardConfirmation: true,
        bountyAnswered: true,
        reportRated: true,
        reportCommented: true,
        contentFlagResolved: true,
        favoriteReport: true,
        nearbyReportDigest: false,
        greatReportNearby: false,
        moderatorDecision: false,
        supportEmailReceived: false,
      },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member',
      status: 'active',
      createdAt: T0,
      ...extra,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function seedBody(t: T) {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      source: 'osm',
      name: 'Lake Morey',
      searchText: 'Lake Morey',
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
    }),
  );
}

async function seedReport(
  t: T,
  authorId: Id<'profiles'>,
  waterBodyId: Id<'waterBodies'>,
  extra: Partial<Doc<'reports'>> = {},
) {
  return t.run((ctx) =>
    ctx.db.insert('reports', {
      authorId,
      waterBodyId,
      point: { lat: 0.5, lng: 0.5 },
      skateEndTime: T0,
      reportTime: T0,
      source: 'native',
      iceTypes: [],
      surfaceTags: [],
      photoIds: [],
      hazardIdsCreated: [],
      moderationStatus: 'visible',
      createdAt: T0,
      updatedAt: T0,
      ...extra,
    }),
  );
}

async function seedPutIn(t: T, waterBodyId: Id<'waterBodies'>, extra: Partial<Doc<'putIns'>> = {}) {
  return t.run((ctx) =>
    ctx.db.insert('putIns', {
      waterBodyId,
      coord: { lat: 0.9, lng: 0.5 },
      source: 'osm',
      status: 'visible',
      createdAt: T0,
      ...extra,
    }),
  );
}

async function cardsFor(as: { query: T['query'] } | T, waterBodyId: Id<'waterBodies'>) {
  const res = await as.query(api.reports.listCardsByWaterBody, {
    waterBodyId,
    paginationOpts: { numItems: 20, cursor: null },
  });
  return res.page;
}

describe('the B03 card fields (§11)', () => {
  test('a card carries the thickness summary, the notes excerpt, the tallies and the put-in name', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'author');
    const fan = await seedUser(t, 'fan');
    const critic = await seedUser(t, 'critic');
    const body = await seedBody(t);
    const putInId = await seedPutIn(t, body, { name: 'Lake Morey Boat Ramp' });
    const reportId = await seedReport(t, author.id, body, {
      putInId,
      notes: 'Glass from the ramp to the island.\n\nSnow beyond.',
      iceThickness: {
        readings: [
          { valueCm: 12, method: 'measured' },
          { minCm: 9, maxCm: 11, method: 'estimated' },
        ],
      },
    });
    await t.run(async (ctx) => {
      for (const [raterId, verdict] of [
        [fan.id, 'helpful'],
        [critic.id, 'unhelpful'],
      ] as const) {
        await ctx.db.insert('reportRatings', {
          targetType: 'report',
          targetId: reportId,
          raterId,
          verdict,
          createdAt: T0,
        });
      }
      await ctx.db.insert('comments', {
        reportId,
        authorId: fan.id,
        body: 'Thanks!',
        source: 'native',
        moderationStatus: 'visible',
        createdAt: T0,
      });
      await ctx.db.insert('comments', {
        reportId,
        authorId: critic.id,
        body: 'gone',
        source: 'native',
        moderationStatus: 'removed',
        createdAt: T0,
      });
    });
    const [card] = await cardsFor(t.withIdentity(READER), body);
    expect(card).toMatchObject({
      reportId,
      thickness: { readingCount: 2, minCm: 9, maxCm: 12, methods: ['measured', 'estimated'] },
      // And a way of checking at a time, as the card says it.
      thicknessFound: [
        { method: 'measured', count: 1 },
        { method: 'estimated', count: 1 },
      ],
      notesExcerpt: 'Glass from the ramp to the island. Snow beyond.',
      helpfulCount: 1,
      commentCount: 1,
      putInName: 'Lake Morey Boat Ramp',
    });
    expect(card?.helpfulCountCapped).toBeUndefined();
  });

  test('beside the thin-ice warning a card has all that was found, or nothing where the warning is all', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'author');
    const body = await seedBody(t);
    const thin = { valueCm: 3.81, method: 'measured' as const };
    await seedReport(t, author.id, body, {
      iceThickness: { readings: [thin, { valueCm: 10.16, method: 'measured' }] },
    });
    await seedReport(t, author.id, body, {
      skateEndTime: T0 - 1,
      iceThickness: { readings: [thin] },
    });
    const [both, alone] = await cardsFor(t.withIdentity(READER), body);
    expect(both).toMatchObject({
      thinIce: { found: '1.5″' },
      thicknessFound: [{ method: 'measured', count: 2, figure: { minCm: 3.81, maxCm: 10.16 } }],
    });
    expect(alone?.thinIce?.found).toBe('1.5″');
    expect(alone?.thicknessFound).toBeUndefined();
  });

  test('from off the ice a card has what was measured, and no spot for having held them (D728)', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'author');
    const body = await seedBody(t);
    const held = { method: 'estimated' as const, supportable: true };
    const four = { valueCm: 10.16, method: 'measured' as const, supportable: true };
    await seedReport(t, author.id, body, {
      observedFrom: 'shore',
      iceThickness: { readings: [four, held], scope: 'everywhere_tested' },
    });
    await seedReport(t, author.id, body, {
      skateEndTime: T0 - 1,
      observedFrom: 'shore',
      iceThickness: { readings: [held] },
    });
    const [both, alone] = await cardsFor(t.withIdentity(READER), body);
    expect(both?.thicknessFound).toEqual([
      { method: 'measured', count: 1, figure: { valueCm: 10.16 } },
    ]);
    expect(alone?.thicknessFound).toBeUndefined();
    expect(alone?.thickness).toBeUndefined();
  });

  test("a blocked author's comments aren't counted for the viewer who can't see them", async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'author');
    const viewer = await seedUser(t, 'viewer');
    const troll = await seedUser(t, 'troll');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    await t.run(async (ctx) => {
      await ctx.db.insert('comments', {
        reportId,
        authorId: troll.id,
        body: 'hi',
        source: 'native',
        moderationStatus: 'visible',
        createdAt: T0,
      });
      await ctx.db.insert('blocks', { blockerId: viewer.id, blockedId: troll.id, createdAt: T0 });
    });
    expect((await cardsFor(viewer.as, body))[0]?.commentCount).toBe(0);
    expect((await cardsFor(t.withIdentity(READER), body))[0]?.commentCount).toBe(1);
  });

  test('the tallies stop at the cap and say so', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'author');
    const body = await seedBody(t);
    const reportId = await seedReport(t, author.id, body);
    await t.run(async (ctx) => {
      for (let i = 0; i <= CARD_COUNT_CAP; i++) {
        await ctx.db.insert('reportRatings', {
          targetType: 'report',
          targetId: reportId,
          raterId: author.id,
          verdict: 'helpful',
          createdAt: T0,
        });
        await ctx.db.insert('comments', {
          reportId,
          authorId: author.id,
          body: `c${i}`,
          source: 'native',
          moderationStatus: 'visible',
          createdAt: T0,
        });
      }
    });
    const [card] = await cardsFor(t.withIdentity(READER), body);
    expect(card).toMatchObject({
      helpfulCount: CARD_COUNT_CAP,
      helpfulCountCapped: true,
      commentCount: CARD_COUNT_CAP,
      commentCountCapped: true,
    });
  });

  test('a withheld put-in withholds its name too; the author still sees it', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'author');
    const stranger = await seedUser(t, 'stranger');
    const body = await seedBody(t);
    const putInId = await seedPutIn(t, body, { name: 'Private Dock' });
    await seedReport(t, author.id, body, { putInId, showPutIn: false });
    expect((await cardsFor(stranger.as, body))[0]?.putInName).toBeUndefined();
    expect((await cardsFor(author.as, body))[0]?.putInName).toBe('Private Dock');
  });

  test('an unnamed launch takes its side of the lake; a hidden one, none; nothing measured, no summary', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'author');
    const body = await seedBody(t);
    const unnamed = await seedPutIn(t, body);
    const hidden = await seedPutIn(t, body, { name: 'Hidden', status: 'hidden' });
    await seedReport(t, author.id, body, { putInId: unnamed, skateEndTime: T0 });
    await seedReport(t, author.id, body, { putInId: hidden, skateEndTime: T0 - 1 });
    await seedReport(t, author.id, body, { putInId: unnamed, skateEndTime: T0 - 2 });
    const cards = await cardsFor(t.withIdentity(READER), body);
    expect(cards[0]?.putInName).toBe('North side launch');
    expect(cards[1]?.putInName).toBeUndefined();
    expect(cards[2]?.putInName).toBe('North side launch');
    expect(cards[0]?.thickness).toBeUndefined();
    expect(cards[0]?.thicknessFound).toBeUndefined();
    expect(cards[0]?.notesExcerpt).toBeUndefined();
  });

  test('a launch nobody named is called by the landmark it stands at, one read a lake (D744)', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'author');
    const body = await seedBody(t);
    const putInId = await seedPutIn(t, body);
    const coord = (await t.run((ctx) => ctx.db.get(putInId)))?.coord;
    if (!coord) throw new Error('no launch');
    const landmark = (name: string, removedAt?: number) =>
      t.run((ctx) =>
        ctx.db.insert('bodyLandmarks', {
          waterBodyId: body,
          name,
          kind: 'beach',
          point: coord,
          source: 'osm',
          externalIds: [],
          aliases: [],
          createdAt: T0,
          updatedAt: T0,
          ...(removedAt !== undefined ? { removedAt } : {}),
        }),
      );
    await seedReport(t, author.id, body, { putInId });
    await landmark('Old Beach', T0);
    expect((await cardsFor(t.withIdentity(READER), body))[0]?.putInName).toBe('North side launch');
    await landmark('Cummings Beach');
    expect((await cardsFor(t.withIdentity(READER), body))[0]?.putInName).toBe(
      'Cummings Beach launch',
    );
  });

  test('past what one page may read for names, a launch goes by its side of the lake', async () => {
    const t = convexTest(schema, modules);
    const body = await seedBody(t);
    const putInId = await seedPutIn(t, body);
    const names = await t.run(async (ctx) => {
      const putIn = await ctx.db.get(putInId);
      if (!putIn) throw new Error('no launch');
      await ctx.db.insert('bodyLandmarks', {
        waterBodyId: body,
        name: 'Cummings Beach',
        kind: 'beach',
        point: putIn.coord,
        source: 'osm',
        externalIds: [],
        aliases: [],
        createdAt: T0,
        updatedAt: T0,
      });
      const south = { lat: putIn.coord.lat + 1, lng: putIn.coord.lng };
      const other = 'other lake' as Id<'waterBodies'>;
      const full = new Map([[other, Array.from({ length: LAUNCH_LANDMARKS_READ }) as never[]]]);
      const read = new Map();
      return [
        await launchNameOf(ctx, putIn, south, full),
        await launchNameOf(ctx, putIn, south, read),
        // A name of its own needs none of them.
        await launchNameOf(ctx, { ...putIn, name: 'Town ramp' }, south, new Map()),
        [...read.keys()],
      ];
    });
    expect(names).toEqual(['South side launch', 'Cummings Beach launch', 'Town ramp', [body]]);
  });
});

describe('reports.listCardsByWaterBody (B03 §11)', () => {
  test('the same page as listByWaterBody, as cards, with the put-in opt-out honored', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'author');
    const body = await seedBody(t);
    await seedReport(t, author.id, body, { showPutIn: false, point: { lat: 0.9, lng: 0.9 } });
    await seedReport(t, author.id, body, { skateEndTime: T0 - 1, pointPlaced: true });
    await seedReport(t, author.id, body, { skateEndTime: T0 - 2, moderationStatus: 'hidden' });
    await seedReport(t, author.id, body, { skateEndTime: T0 - 3 });
    const docs = await t.withIdentity(READER).query(api.reports.listByWaterBody, {
      waterBodyId: body,
      paginationOpts: { numItems: 20, cursor: null },
    });
    const cards = await cardsFor(t.withIdentity(READER), body);
    expect(cards.map((c) => c.reportId)).toEqual(docs.page.map((d) => d._id));
    // The redacted card draws no put-in on its silhouette.
    expect(cards[0]?.silhouette?.putIn).toBeUndefined();
    expect(cards[1]?.silhouette?.putIn).toEqual({ lat: 0.5, lng: 0.5 });
    // Nor does one that never said where: its point is the lake's own middle. Its author is shown none either.
    const own = await cardsFor(t.withIdentity({ subject: 'author' }), body);
    for (const list of [cards, own]) {
      expect(list).toHaveLength(3);
      expect(list[2]?.silhouette).toBeDefined();
      expect(list[2]?.silhouette?.putIn).toBeUndefined();
    }
  });

  test('says its post’s title, on each lake it covers, and never of one hidden or withdrawn', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'author');
    const [morey, fairlee] = [await seedBody(t), await seedBody(t)];
    const seedPost = async (
      waterBodyIds: Id<'waterBodies'>[],
      post: Partial<Doc<'posts'>>,
      report: Partial<Doc<'reports'>> = {},
    ) => {
      const reportIds: Id<'reports'>[] = [];
      for (const id of waterBodyIds) reportIds.push(await seedReport(t, author.id, id, report));
      const postId = await t.run((ctx) =>
        ctx.db.insert('posts', {
          authorId: author.id,
          reportIds,
          photoIds: [],
          latestSkateEndTime: T0,
          moderationStatus: 'visible',
          createdAt: T0,
          updatedAt: T0,
          ...post,
        }),
      );
      await t.run(async (ctx) => {
        for (const id of reportIds) await ctx.db.patch(id, { postId });
      });
    };
    await seedPost([morey, fairlee], { title: 'Two lakes before lunch', body: 'The whole story.' });
    await seedPost([morey], { body: 'No title on this one.' }, { skateEndTime: T0 - 1 });
    // The report is hidden with its post, or removed by its author: neither is listed, title and all.
    const gone = { skateEndTime: T0 - 2, moderationStatus: 'hidden' } as const;
    await seedPost([morey], { title: 'Hidden words', moderationStatus: 'hidden' }, gone);
    await seedPost(
      [morey],
      { title: 'Withdrawn words', moderationStatus: 'removed', authorDeletedAt: T0 },
      { ...gone, moderationStatus: 'removed' },
    );
    // Should a report ever outlast its post's visibility, the title still doesn't show.
    await seedPost(
      [morey],
      { title: 'Left behind', moderationStatus: 'removed' },
      { skateEndTime: T0 - 3 },
    );
    const as = t.withIdentity(READER);
    const cards = await cardsFor(as, morey);
    expect(cards.map((c) => c.postTitle)).toEqual(['Two lakes before lunch', undefined, undefined]);
    expect((await cardsFor(as, fairlee)).map((c) => c.postTitle)).toEqual([
      'Two lakes before lunch',
    ]);
    expect(JSON.stringify(cards)).not.toMatch(/story|words|behind/);
  });

  test('narrows to a bay through the same join as the raw list', async () => {
    const t = convexTest(schema, modules);
    const author = await seedUser(t, 'author');
    const body = await seedBody(t);
    const other = await seedBody(t);
    const bay = await t.run((ctx) =>
      ctx.db.insert('waterBodySubAreas', {
        waterBodyId: body,
        name: 'North Bay',
        searchText: 'North Bay',
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [0, 0.5],
              [0, 1],
              [1, 1],
              [1, 0.5],
              [0, 0.5],
            ],
          ],
        },
        bbox: { minLat: 0.5, minLng: 0, maxLat: 1, maxLng: 1 },
        centroid: { lat: 0.75, lng: 0.5 },
        surfaceAreaSqM: 1,
        displayScore: 1,
        minVisibleZoom: 10,
        createdByUserId: author.id,
        createdAt: T0,
        updatedAt: T0,
      }),
    );
    const inBay = await seedReport(t, author.id, body, { subAreaId: bay });
    await t.run((ctx) =>
      ctx.db.insert('reportSubAreas', {
        reportId: inBay,
        subAreaId: bay,
        waterBodyId: body,
        moderationStatus: 'visible',
        skateEndTime: T0,
      }),
    );
    await seedReport(t, author.id, body, { skateEndTime: T0 - 1 });
    const res = await t.withIdentity(READER).query(api.reports.listCardsByWaterBody, {
      waterBodyId: body,
      subAreaId: bay,
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(res.page.map((c) => c.reportId)).toEqual([inBay]);
    await expect(
      t.withIdentity(READER).query(api.reports.listCardsByWaterBody, {
        waterBodyId: other,
        subAreaId: bay,
        paginationOpts: { numItems: 20, cursor: null },
      }),
    ).rejects.toThrow(/not on this water body/);
  });
});
