import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import schema from './schema';

/**
 * **What a report on thin ice is stored with, and what each read of it says** (D502): the audience held
 * on every way in, the author's answers kept, replaced and dropped with the readings, and the warning on
 * every compact row a skater sees.
 */
const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const IN = 2.54;
const NOW = Date.UTC(2027, 0, 16, 17);
const HOUR = 3_600_000;
const measured = (...inches: number[]) => ({
  readings: inches.map((n) => ({ method: 'measured' as const, valueCm: n * IN })),
});
const CONTEXT = {
  reach: 'near_shore' as const,
  gear: ['ice_claws' as const, 'throw_rope' as const],
  company: 'with_others' as const,
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

async function seedUser(t: T, subject: string) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      homeCoord: { lat: 0.5, lng: 0.5 },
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
      createdAt: NOW,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

const seedLake = (t: T) =>
  t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      source: 'osm',
      name: 'Loon Pond',
      searchText: 'Loon Pond',
      type: 'lakePond',
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            [0, 0],
          ],
        ],
      },
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      centroid: { lat: 0.5, lng: 0.5 },
      dedupStatus: 'clean',
      createdAt: NOW,
    }),
  );

/** What a phone from before the warning sends: the author's own pick, and no thin-ice answers. */
const OLDER = {
  skateEndTime: NOW - 3 * HOUR,
  iceTypes: ['black_ice' as const],
  surfaceTags: ['glass' as const],
  suitability: 'beginner_friendly' as const,
  skateQuality: 'great' as const,
};

async function world() {
  const t = harness();
  const lake = await seedLake(t);
  const author = await seedUser(t, 'author');
  const stored = async (id: Id<'reports'>) => {
    const report = await t.run((ctx) => ctx.db.get(id));
    if (!report) throw new Error('no report');
    return report;
  };
  return { t, lake, author, stored };
}

describe('the audience is held on every way in', () => {
  test.each([
    ['1.5″', measured(1.5), 'experienced_only'],
    ['5″ with an inch at the inlet', measured(5, 1), 'beginner_friendly'],
    ['exactly 2″', measured(2), 'beginner_friendly'],
  ])('reports.create, %s', async (_, iceThickness, kept) => {
    const { lake, author, stored } = await world();
    const id = await author.as.mutation(api.reports.create, {
      ...OLDER,
      waterBodyId: lake,
      iceThickness,
    });
    // Taken, never refused; and *Great* is the author's to say.
    expect(await stored(id)).toMatchObject({ suitability: kept, skateQuality: 'great' });
  });

  test('posts.create, each report by its own readings', async () => {
    const { lake, author, stored } = await world();
    const { reportIds } = await author.as.mutation(api.posts.create, {
      reports: [
        { ...OLDER, waterBodyId: lake, iceThickness: measured(1.5), thinIceContext: CONTEXT },
        {
          ...OLDER,
          waterBodyId: lake,
          skateEndTime: NOW - 5 * HOUR,
          iceThickness: measured(5),
          thinIceContext: CONTEXT,
        },
      ],
    });
    expect(await stored(reportIds[0] as Id<'reports'>)).toMatchObject({
      suitability: 'experienced_only',
      thinIceContext: CONTEXT,
    });
    const thick = await stored(reportIds[1] as Id<'reports'>);
    expect(thick.suitability).toBe('beginner_friendly');
    // Nothing thin in it, so there is nothing for the answers to be about.
    expect(thick.thinIceContext).toBeUndefined();
  });

  test('reports.update, both ways, with Don’t go left as it is', async () => {
    const { lake, author, stored } = await world();
    const reportId = await author.as.mutation(api.reports.create, {
      ...OLDER,
      waterBodyId: lake,
      iceThickness: measured(5),
    });
    const edit = (over: object) =>
      author.as.mutation(api.reports.update, { ...OLDER, reportId, ...over });
    await edit({ iceThickness: measured(1.5) });
    expect((await stored(reportId)).suitability).toBe('experienced_only');
    await edit({ iceThickness: measured(1.5), suitability: 'dont_go' });
    expect((await stored(reportId)).suitability).toBe('dont_go');
    await edit({ iceThickness: measured(5, 1.5) });
    expect((await stored(reportId)).suitability).toBe('beginner_friendly');
  });
});

describe('a report that wasn’t made on the ice', () => {
  const { skateQuality: _quality, suitability: _audience, ...LOOKED } = OLDER;

  test.each(['shore', 'secondhand'] as const)(
    'from %s is taken with no answer to how it was, and given none',
    async (observedFrom) => {
      const { lake, author, stored } = await world();
      const { reportIds } = await author.as.mutation(api.posts.create, {
        reports: [
          { ...LOOKED, waterBodyId: lake, observedFrom, iceThickness: measured(1.5) },
          {
            ...LOOKED,
            waterBodyId: lake,
            skateEndTime: NOW - 5 * HOUR,
            observedFrom,
            suitability: 'dont_go',
            iceThickness: measured(1.5),
          },
        ],
      });
      const [bare, dontGo] = await Promise.all((reportIds as Id<'reports'>[]).map(stored));
      expect(bare).not.toHaveProperty('suitability');
      expect(bare).not.toHaveProperty('skateQuality');
      expect(dontGo?.suitability).toBe('dont_go');
    },
  );

  test('loses an audience and a good word an older app sends, on the way in and on an edit', async () => {
    const { lake, author, stored } = await world();
    const id = await author.as.mutation(api.reports.create, {
      ...OLDER,
      waterBodyId: lake,
      observedFrom: 'shore',
      iceThickness: measured(1.5),
    });
    expect(await stored(id)).not.toHaveProperty('suitability');
    expect(await stored(id)).not.toHaveProperty('skateQuality');
    await author.as.mutation(api.reports.update, {
      ...OLDER,
      reportId: id,
      observedFrom: 'on_ice',
      iceThickness: measured(5),
    });
    expect(await stored(id)).toMatchObject({
      suitability: 'beginner_friendly',
      skateQuality: 'great',
    });
    await author.as.mutation(api.reports.update, { ...OLDER, reportId: id, observedFrom: 'shore' });
    expect(await stored(id)).not.toHaveProperty('suitability');
    expect(await stored(id)).not.toHaveProperty('skateQuality');
    // A word that only warns is theirs to say from anywhere.
    await author.as.mutation(api.reports.update, {
      ...OLDER,
      reportId: id,
      observedFrom: 'shore',
      skateQuality: 'poor',
    });
    expect((await stored(id)).skateQuality).toBe('poor');
  });

  test('from before the rule keeps what it has, and is read without it', async () => {
    const { t, lake, author, stored } = await world();
    const id = await author.as.mutation(api.reports.create, {
      ...OLDER,
      waterBodyId: lake,
      observedFrom: 'shore',
    });
    await t.run((ctx) =>
      ctx.db.patch(id, { suitability: 'experienced_only', skateQuality: 'great' }),
    );
    const read = async () => {
      const cards = await author.as.query(api.reports.recentCardsForBodies, {
        waterBodyIds: [lake],
      });
      return cards.find((card) => card.reportId === id);
    };
    expect(await read()).not.toHaveProperty('suitability');
    expect(await read()).not.toHaveProperty('skateQuality');
    expect((await stored(id)).skateQuality).toBe('great');
    await t.run((ctx) => ctx.db.patch(id, { suitability: 'dont_go', skateQuality: 'poor' }));
    expect(await read()).toMatchObject({ suitability: 'dont_go', skateQuality: 'poor' });
    expect((await stored(id)).observedFrom).toBe('shore');
  });
});

describe('a thickness as it was typed', () => {
  test('is kept beside the centimeters, and an older phone’s report has none', async () => {
    const { lake, author, stored } = await world();
    const reading = {
      method: 'measured' as const,
      minCm: 3.25 * IN,
      maxCm: 4 * IN,
      asTyped: { unit: 'in' as const, low: '3 1/4', high: '4' },
    };
    const id = await author.as.mutation(api.reports.create, {
      ...OLDER,
      waterBodyId: lake,
      iceThickness: { readings: [reading, ...measured(5).readings] },
    });
    expect((await stored(id)).iceThickness?.readings).toEqual([reading, ...measured(5).readings]);
  });

  test('is dropped when it says another number, and never decides the audience', async () => {
    const { lake, author, stored } = await world();
    const id = await author.as.mutation(api.reports.create, {
      ...OLDER,
      waterBodyId: lake,
      iceThickness: {
        readings: [{ method: 'measured', valueCm: 4, asTyped: { unit: 'cm', low: '40' } }],
      },
    });
    const report = await stored(id);
    expect(report.iceThickness?.readings).toEqual([{ method: 'measured', valueCm: 4 }]);
    expect(report.suitability).toBe('experienced_only');
  });
});

describe('how the author was out there', () => {
  test('is stored, read back whole, exported, and the last save wins', async () => {
    const { t, lake, author, stored } = await world();
    const reader = await seedUser(t, 'reader');
    const reportId = await author.as.mutation(api.reports.create, {
      ...OLDER,
      waterBodyId: lake,
      iceThickness: measured(1.5),
      thinIceContext: CONTEXT,
    });
    expect((await reader.as.query(api.reports.get, { reportId }))?.thinIceContext).toEqual(CONTEXT);
    const data = await t.query(internal.dataExport.collect, { userId: author.id });
    expect(JSON.stringify(data)).toContain(JSON.stringify(CONTEXT.gear));

    const edit = (over: object) =>
      author.as.mutation(api.reports.update, {
        ...OLDER,
        reportId,
        iceThickness: measured(1.5),
        ...over,
      });
    await edit({ thinIceContext: { reach: 'stepped_on' } });
    expect((await stored(reportId)).thinIceContext).toEqual({ reach: 'stepped_on' });
    await edit({});
    expect((await stored(reportId)).thinIceContext).toBeUndefined();

    // What each save replaced is in the history.
    const revisions = await t.run((ctx) => ctx.db.query('contentRevisions').collect());
    expect(
      revisions.map((r) => (r.snapshot as { thinIceContext?: unknown }).thinIceContext),
    ).toEqual([CONTEXT, { reach: 'stepped_on' }]);
  });

  test('goes when the readings no longer say thin ice', async () => {
    const { lake, author, stored } = await world();
    const reportId = await author.as.mutation(api.reports.create, {
      ...OLDER,
      waterBodyId: lake,
      iceThickness: measured(1.5),
      thinIceContext: CONTEXT,
    });
    await author.as.mutation(api.reports.update, {
      ...OLDER,
      reportId,
      iceThickness: measured(5),
      thinIceContext: CONTEXT,
    });
    expect((await stored(reportId)).thinIceContext).toBeUndefined();
  });

  test('an answer this build doesn’t know is refused at the door', async () => {
    const { lake, author } = await world();
    await expect(
      author.as.mutation(api.reports.create, {
        ...OLDER,
        waterBodyId: lake,
        iceThickness: measured(1.5),
        thinIceContext: { reach: 'flew_over' },
      } as never),
    ).rejects.toThrow();
  });
});

describe('the warning on every compact row', () => {
  // The figure rides with the words, so a reader in centimeters is told it in theirs.
  const figure = (inches: number) => ({ method: 'measured', valueCm: inches * IN });
  const THIN = { underTwo: true, throughout: true, found: '1.5″', figure: figure(1.5) };
  const SPOT = { underTwo: true, throughout: false, found: '1″', figure: figure(1) };

  test.each([
    ['thin', measured(1.5), THIN],
    ['a thin spot', measured(5, 1), SPOT],
    ['neither', measured(5), undefined],
    ['nothing measured', undefined, undefined],
  ])(
    'the lake’s reports, the feed and the offline cache: %s',
    async (_, iceThickness, expected) => {
      const { t, lake, author } = await world();
      const reader = await seedUser(t, 'reader');
      await author.as.mutation(api.reports.create, {
        ...OLDER,
        waterBodyId: lake,
        ...(iceThickness ? { iceThickness } : {}),
      });
      const paginationOpts = { numItems: 10, cursor: null };
      const onLake = await reader.as.query(api.reports.listCardsByWaterBody, {
        waterBodyId: lake,
        paginationOpts,
      } as never);
      const cached = await reader.as.query(api.reports.recentCardsForBodies, {
        waterBodyIds: [lake],
      });
      const feed = await reader.as.query(api.posts.listFeed, { paginationOpts } as never);
      // Every card in each answer, wherever its shape keeps them.
      for (const answer of [onLake, cached, feed]) {
        const cards = cardsIn(answer);
        expect(cards).toHaveLength(1);
        expect(cards[0]?.thinIce).toEqual(expected);
        // Absent when there is none, never a null to be read as an all-clear.
        expect('thinIce' in (cards[0] ?? {})).toBe(expected !== undefined);
      }
    },
  );

  test('a bounty’s answers', async () => {
    const { t, lake, author } = await world();
    const requester = await seedUser(t, 'requester');
    const bountyId = await requester.as.action(api.bounties.create, { waterBodyId: lake });
    vi.setSystemTime(NOW + 4 * HOUR);
    for (const [i, iceThickness] of [measured(1.5), measured(5)].entries()) {
      await author.as.mutation(api.reports.create, {
        ...OLDER,
        waterBodyId: lake,
        skateEndTime: NOW + (i + 1) * HOUR,
        iceThickness,
      });
    }
    const detail = await requester.as.query(api.bounties.getDetail, { bountyId });
    expect(detail?.fulfillingReports.map((r) => r.thinIce)).toEqual([THIN, undefined]);
    expect(detail?.fulfillingReports.map((r) => 'thinIce' in r)).toEqual([true, false]);
  });
});

/** The report cards anywhere in a query's answer: the objects that carry a skate's quality and its lake. */
function cardsIn(value: unknown): { thinIce?: unknown }[] {
  if (Array.isArray(value)) return value.flatMap(cardsIn);
  if (value === null || typeof value !== 'object') return [];
  const o = value as Record<string, unknown>;
  if ('skateQuality' in o && 'surfaceTags' in o) return [o];
  return Object.values(o).flatMap(cardsIn);
}

describe('the thin ice switch', () => {
  test('is absent until chosen, then stored, and leaves the others alone', async () => {
    const { t, author } = await world();
    const prefs = async () => (await t.run((ctx) => ctx.db.get(author.id)))?.notificationPrefs;
    expect((await prefs())?.thinIceReport).toBeUndefined();
    await author.as.mutation(api.profiles.setNotificationPrefs, {
      prefs: { favoriteReport: false },
    });
    // Changing another never answers this one for them.
    expect((await prefs())?.thinIceReport).toBeUndefined();
    await author.as.mutation(api.profiles.setNotificationPrefs, { prefs: { thinIceReport: true } });
    expect(await prefs()).toMatchObject({ thinIceReport: true, favoriteReport: false });
  });
});
