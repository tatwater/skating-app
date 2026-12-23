import {
  describeNotification,
  NOTIFICATION_PREF_DEFAULTS,
  NOTIFICATION_TYPES,
  REPORT_CHIP_NOTE_MAX_CHARS,
  REPORT_MAX_CHIPS_PER_FIELD,
  REPORT_MAX_READINGS,
  REPORT_NOTES_MAX_CHARS,
} from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { OTHER_REPORTS_READ } from './lib/notificationResolve';
import { enqueueReportNotice, MARK_REPORT_IDS, REPORT_NOTICE_IDS } from './notifications';
import schema from './schema';

/**
 * **Who hears about a report that is thin throughout, and how** (D502). The table these hold:
 *
 * | who | a report under 2″, with nothing thicker |
 * |---|---|
 * | favorited, box not ticked | in the bell, marked *Thin ice*; no push |
 * | favorited, box ticked | bell and push, with the figure |
 * | nearby *great ice*, box not ticked | nothing |
 * | within the drive, box ticked | bell and push, whatever the rating; never *Great ice reported* |
 *
 * It stays in digests, marked, and a *Don't go* on a favorite keeps its push. A report with one thin
 * spot on thicker ice (5″, and 1″ at the inlet) goes to whoever it always did, and is marked.
 *
 * Each test posts through `reports.create`, runs the fan-out the scheduler would, flushes, and reads
 * the bell (`notifications.list`) and the push sender's own read (`loadForDelivery`).
 */
const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const IN = 2.54;
const NOW = Date.UTC(2027, 0, 16, 17);
const reading = (inches: number) => ({ method: 'measured' as const, valueCm: inches * IN });
const measured = (...inches: number[]) => ({ readings: inches.map(reading) });
const between = (min: number, max: number) => ({
  readings: [{ method: 'estimated' as const, minCm: min * IN, maxCm: max * IN }],
});
/** Mostly 5″, with an inch at the inlet. */
const MIXED = measured(5, 1);

// Fake timers from the first schedule on: a write schedules its fan-out, and a test drives that by hand.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

const SQUARE: Polygon = {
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
};

type Prefs = Doc<'profiles'>['notificationPrefs'];

/** Someone with a phone that takes pushes, in the lake's 30-minute band, their switches at the defaults. */
async function seedPerson(
  t: T,
  subject: string,
  prefs: Partial<Prefs> = {},
  over: Partial<Doc<'profiles'>> = {},
) {
  // A profile from before the switch carries no key for it, so none is written unless asked for.
  const { thinIceReport: _, ...before } = NOTIFICATION_PREF_DEFAULTS;
  const id = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      homeCoord: { lat: 0.5, lng: 0.5 },
      cachedIsochrones: { band30: SQUARE },
      outerRadiusMeters: 50_000,
      driveTimePrefMinutes: 60,
      allRadiusMinutes: 30,
      greatRadiusMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: { ...before, ...prefs },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member',
      status: 'active',
      createdAt: NOW,
      ...over,
    });
    return userId;
  });
  const as = t.withIdentity({ subject });
  await as.mutation(api.pushTokens.register, {
    token: `ExponentPushToken[${subject}]`,
    platform: 'android',
  });
  return { id, as };
}
type Person = Awaited<ReturnType<typeof seedPerson>>;

async function seedLake(t: T, name = 'Loon Pond') {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      source: 'osm',
      name,
      searchText: name,
      type: 'lakePond',
      polygon: SQUARE,
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      centroid: { lat: 0.5, lng: 0.5 },
      dedupStatus: 'clean',
      createdAt: NOW,
    }),
  );
}

let posted = 0;
/** Post a report and run its distance fan-out, as the scheduler does. */
async function post(
  t: T,
  author: Person,
  waterBodyId: Id<'waterBodies'>,
  over: Record<string, unknown> = {},
): Promise<Id<'reports'>> {
  posted += 1;
  const reportId = await author.as.mutation(api.reports.create, {
    waterBodyId,
    skateEndTime: NOW - 3 * 3_600_000 + posted,
    surfaceTags: ['glass'],
    suitability: 'beginner_friendly',
    skateQuality: 'great',
    ...over,
  } as never);
  await t.mutation(internal.notifications.fanOutNearbyNotifications, { reportId });
  return reportId;
}

const edit = (author: Person, reportId: Id<'reports'>, over: Record<string, unknown>) =>
  author.as.mutation(api.reports.update, {
    reportId,
    skateEndTime: NOW - 3 * 3_600_000,
    iceTypes: ['black_ice'],
    surfaceTags: ['glass'],
    suitability: 'experienced_only',
    skateQuality: 'great',
    ...over,
  } as never);

const queue = (t: T) => t.run((ctx) => ctx.db.query('notificationQueue').collect());

/** Deliver everything queued, now. */
async function flush(t: T) {
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query('notificationQueue').collect()) {
      await ctx.db.patch(row._id, { flushAfter: Date.now() - 1 });
    }
  });
  await t.mutation(internal.notifications.flushNotificationQueue, {});
  expect(await queue(t)).toEqual([]);
}

/** What one person's bell says, by title, and whether each row rings their phone. */
async function heard(t: T, person: Person) {
  const { page } = await person.as.query(api.notifications.list, {
    paginationOpts: { numItems: 20, cursor: null },
    knows: [...NOTIFICATION_TYPES],
  });
  const out = [];
  for (const view of page) {
    const [row] = await t.query(internal.notificationDelivery.loadForDelivery, {
      notificationIds: [view.id as Id<'notifications'>],
    });
    const { title, detail } = describeNotification(view);
    out.push({
      type: view.type,
      title,
      ...(detail !== undefined ? { detail } : {}),
      push: (row?.push?.length ?? 0) > 0,
      email: row?.email != null,
    });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

const favorite = (person: Person, waterBodyId: Id<'waterBodies'>) =>
  person.as.mutation(api.waterBodyFavorites.toggle, { waterBodyId });

const THIN_ON = { thinIceReport: true } as const;
/** A favorite's news, with its push. */
const NEWS = {
  type: 'favorite_report',
  title: 'New report on Loon Pond',
  push: true,
  email: false,
};
const GREAT = {
  type: 'great_report_nearby',
  title: 'Great ice reported on Loon Pond',
  push: true,
  email: false,
};
const SILENT = { ...NEWS, detail: 'Thin ice: 1.5″', push: false };
const RINGS = {
  type: 'thin_ice_report',
  title: 'Thin ice reported on Loon Pond: 1.5″',
  push: true,
  email: false,
};
const SPOT = 'Thin ice: 1″';

describe('the alert table: thin throughout, and one thin spot on thicker ice', () => {
  test('favorited, not asked for: in the bell, marked, no push and no email', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    await favorite(author, lake);
    await post(t, author, lake, { iceThickness: measured(1.5) });
    await flush(t);
    expect(await heard(t, fan)).toEqual([SILENT]);
    // Unread like any other row, so the bell shows there is something.
    expect(await fan.as.query(api.notifications.unreadCount, {})).toBe(1);
    expect(await heard(t, author)).toEqual([]);
  });

  test('… with thicker ice beside it: rings as ever, marked', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    await post(t, author, lake, { iceThickness: MIXED });
    await flush(t);
    expect(await heard(t, fan)).toEqual([{ ...NEWS, detail: SPOT }]);
  });

  test('favorited, asked for: bell and push, with the figure', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    // Far away: a favorite is heard about at any distance.
    const fan = await seedPerson(t, 'fan', THIN_ON, { cachedIsochrones: {} });
    await favorite(fan, lake);
    await post(t, author, lake, { iceThickness: measured(1.5), skateQuality: 'poor' });
    await flush(t);
    expect(await heard(t, fan)).toEqual([RINGS]);
  });

  test('… with thicker ice beside it: the favorite’s ordinary notice, marked', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const fan = await seedPerson(t, 'fan', THIN_ON);
    await favorite(fan, lake);
    await post(t, author, lake, { iceThickness: MIXED });
    await flush(t);
    expect(await heard(t, fan)).toEqual([{ ...NEWS, detail: SPOT }]);
  });

  test('nearby great ice, not asked for: nothing, however good the skate was', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    await seedPerson(t, 'near', { greatReportNearby: true });
    await post(t, author, lake, { iceThickness: measured(1.5) });
    expect(await queue(t)).toEqual([]);
  });

  test('… with thicker ice beside it: great ice as ever, marked', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const near = await seedPerson(t, 'near', { greatReportNearby: true });
    await post(t, author, lake, { iceThickness: MIXED });
    await flush(t);
    expect(await heard(t, near)).toEqual([{ ...GREAT, detail: SPOT }]);
  });

  test.each(['great', 'good', 'poor', undefined])(
    'within the drive, asked for: bell and push at a rating of %s, never as great ice',
    async (skateQuality) => {
      const t = harness();
      const lake = await seedLake(t);
      const author = await seedPerson(t, 'author');
      const near = await seedPerson(t, 'near', { ...THIN_ON, greatReportNearby: true });
      await post(t, author, lake, { iceThickness: measured(1.5), skateQuality });
      await flush(t);
      expect(await heard(t, near)).toEqual([RINGS]);
    },
  );

  test('… with thicker ice beside it: no thin ice notice, and great ice only for who asked for that', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const near = await seedPerson(t, 'near', THIN_ON);
    const both = await seedPerson(t, 'both', { ...THIN_ON, greatReportNearby: true });
    await post(t, author, lake, { iceThickness: MIXED });
    await flush(t);
    expect(await heard(t, near)).toEqual([]);
    expect(await heard(t, both)).toEqual([{ ...GREAT, detail: SPOT }]);
  });

  test('asked for, but out of the drive, with none set, or not to be notified: nothing', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    await seedPerson(t, 'far', THIN_ON, { cachedIsochrones: {} });
    await seedPerson(t, 'unset', THIN_ON, { allRadiusMinutes: undefined });
    const banned = await seedPerson(t, 'banned', THIN_ON);
    await t.run((ctx) => ctx.db.patch(banned.id, { status: 'banned' }));
    await post(t, author, lake, { iceThickness: measured(1.5) });
    expect(await queue(t)).toEqual([]);
  });

  test('one or two pokes count, and read as pokes; three don’t', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const near = await seedPerson(t, 'near', THIN_ON);
    const poke = (pokeCount: number) => ({ readings: [{ method: 'poke' as const, pokeCount }] });
    await post(t, author, lake, { iceThickness: poke(3) });
    expect(await queue(t)).toEqual([]);
    await post(t, author, lake, { iceThickness: poke(2) });
    await flush(t);
    expect((await heard(t, near))[0]?.title).toBe(
      'Thin ice reported on Loon Pond: through in 2 pokes',
    );
  });

  test.each([
    ['thin throughout', measured(1.5), 'Thin ice: 1.5″'],
    ['with a thin spot', MIXED, SPOT],
    ['on thicker ice', measured(5), undefined],
  ])('Don’t go on a favorite keeps its push: %s', async (_, iceThickness, detail) => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    await post(t, author, lake, { iceThickness, suitability: 'dont_go', skateQuality: 'poor' });
    await flush(t);
    expect(await heard(t, fan)).toEqual([{ ...NEWS, ...(detail ? { detail } : {}) }]);
  });

  test('the favorite and the nearby notice are one, by the lake or by its bay', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const both = await seedPerson(t, 'both', { ...THIN_ON, greatReportNearby: true });
    const bayFan = await seedPerson(t, 'bayFan', THIN_ON);
    const bay = await t.run((ctx) =>
      ctx.db.insert('waterBodySubAreas', {
        waterBodyId: lake,
        name: 'West Bay',
        searchText: 'West Bay',
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [0, 0],
              [0, 1],
              [0.5, 1],
              [0.5, 0],
              [0, 0],
            ],
          ],
        },
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 0.5 },
        centroid: { lat: 0.5, lng: 0.25 },
        surfaceAreaSqM: 500_000,
        displayScore: 1,
        minVisibleZoom: 10,
        createdByUserId: author.id,
        createdAt: NOW,
        updatedAt: NOW,
      }),
    );
    await favorite(both, lake);
    await bayFan.as.mutation(api.waterBodyFavorites.toggle, { waterBodyId: lake, subAreaId: bay });
    await post(t, author, lake, {
      iceThickness: measured(1.5),
      point: { lat: 0.5, lng: 0.25 },
    });
    expect(await queue(t)).toHaveLength(2);
    // Out of the bay, its fan is someone nearby like any other: told once, by the nearby notice.
    await post(t, author, lake, { iceThickness: measured(1.5), point: { lat: 0.5, lng: 0.8 } });
    expect((await queue(t)).map((r) => r.kind).sort()).toEqual(['favorite', 'favorite', 'thin']);
    await t.run(async (ctx) => {
      for (const r of await ctx.db.query('notificationQueue').collect()) {
        if (r.kind === 'thin') await ctx.db.delete(r._id);
      }
    });
    await flush(t);
    expect(await heard(t, bayFan)).toEqual([
      { ...RINGS, title: 'Thin ice reported in West Bay (Loon Pond): 1.5″' },
    ]);
    expect(await heard(t, both)).toHaveLength(1);
  });

  test('favorites switched off but thin ice asked for: the thin one only', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const fan = await seedPerson(
      t,
      'fan',
      { ...THIN_ON, favoriteReport: false },
      { cachedIsochrones: {} },
    );
    await favorite(fan, lake);
    await post(t, author, lake, { iceThickness: measured(5) });
    await post(t, author, lake, { iceThickness: MIXED });
    expect(await queue(t)).toEqual([]);
    await post(t, author, lake, { iceThickness: measured(1.5) });
    await flush(t);
    expect(await heard(t, fan)).toEqual([RINGS]);
  });
});

describe('where the line is', () => {
  /** The warning is wider than the alerts' line: these carry it, and go to whoever they always did. */
  test.each([
    ['exactly 2″', measured(2), 'Thin ice: 2″'],
    ['2–3″', between(2, 3), 'Thin ice: 2–3″'],
    [
      'a spot that didn’t hold',
      { readings: [{ ...reading(5), supportable: false }] },
      'Thin ice: didn’t hold',
    ],
  ])('%s changes who hears about it for no one, and is marked', async (_, iceThickness, detail) => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    const near = await seedPerson(t, 'near', { greatReportNearby: true });
    const asked = await seedPerson(t, 'asked', THIN_ON);
    await post(t, author, lake, { iceThickness });
    await flush(t);
    expect(await heard(t, fan)).toEqual([{ ...NEWS, detail }]);
    expect(await heard(t, near)).toEqual([{ ...GREAT, detail }]);
    expect(await heard(t, asked)).toEqual([]);
  });

  test('a range from under 2″ counts by its floor', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const near = await seedPerson(t, 'near', THIN_ON);
    await post(t, author, lake, { iceThickness: between(1.5, 3) });
    await flush(t);
    expect((await heard(t, near))[0]?.title).toBe('Thin ice reported on Loon Pond: 1.5–3″');
  });
});

describe('several reports on one lake inside the window', () => {
  test('two thin ones are one notice; for a favorite not asked for, still silent', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const near = await seedPerson(t, 'near', THIN_ON);
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    await post(t, author, lake, { iceThickness: measured(1) });
    vi.setSystemTime(NOW + 1000);
    await post(t, author, lake, { iceThickness: measured(1.5) });
    await flush(t);
    expect(await heard(t, near)).toEqual([
      { ...RINGS, title: '2 thin ice reports on Loon Pond', detail: 'Thin ice: 1.5″' },
    ]);
    expect(await heard(t, fan)).toEqual([{ ...SILENT, title: '2 new reports on Loon Pond' }]);
  });

  test.each([
    ['before', [1.5, 5]],
    ['after', [5, 1.5]],
  ])('a thin one %s a thicker one rings the favorite as ever, marked', async (_, order) => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const fan = await seedPerson(t, 'fan');
    const asked = await seedPerson(t, 'asked', THIN_ON);
    await favorite(fan, lake);
    await favorite(asked, lake);
    for (const [i, inches] of order.entries()) {
      vi.setSystemTime(NOW + i * 1000);
      await post(t, author, lake, { iceThickness: measured(inches) });
    }
    await flush(t);
    const marked = { ...NEWS, title: '2 new reports on Loon Pond', detail: 'Thin ice: 1.5″' };
    expect(await heard(t, fan)).toEqual([marked]);
    expect(await heard(t, asked)).toEqual([marked]);
  });

  test('favorites off, thin ice on: only the thin ones are counted', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const fan = await seedPerson(t, 'fan', { ...THIN_ON, favoriteReport: false });
    await favorite(fan, lake);
    await post(t, author, lake, { iceThickness: measured(1.5) });
    const second = await post(t, author, lake, { iceThickness: measured(1.25) });
    await edit(author, second, { iceThickness: measured(5) });
    await flush(t);
    expect(await heard(t, fan)).toEqual([RINGS]);
  });

  test('great ice is said only of the ones that aren’t thin, and a thin spot among them is marked', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const near = await seedPerson(t, 'near', { greatReportNearby: true });
    const inOrder = [MIXED, measured(5), measured(4)];
    const ids: Id<'reports'>[] = [];
    for (const [i, iceThickness] of inOrder.entries()) {
      vi.setSystemTime(NOW + i * 1000);
      ids.push(await post(t, author, lake, { iceThickness }));
    }
    await edit(author, ids[2] as Id<'reports'>, { iceThickness: measured(1.5) });
    await flush(t);
    expect(await heard(t, near)).toEqual([
      { ...GREAT, title: '2 great reports on Loon Pond', detail: SPOT },
    ]);
  });

  test('a notice remembers only its newest reports, and still counts them all', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    const reportId = await post(t, author, lake, { iceThickness: measured(1.5) });
    await t.run(async (ctx) => {
      const row = await ctx.db.query('notificationQueue').unique();
      if (!row) throw new Error('nothing queued');
      await ctx.db.patch(row._id, {
        reportIds: Array.from({ length: REPORT_NOTICE_IDS }, () => reportId),
        count: REPORT_NOTICE_IDS,
      });
    });
    const newest = await post(t, author, lake, { iceThickness: measured(1.5) });
    const [row] = await queue(t);
    expect(row?.reportIds).toHaveLength(REPORT_NOTICE_IDS);
    expect(row?.reportIds?.at(-1)).toBe(newest);
    expect(row?.count).toBe(REPORT_NOTICE_IDS + 1);
  });
});

describe('an edit before the notice goes', () => {
  test('made thin throughout: no great-ice push, and the favorite goes quiet', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const near = await seedPerson(t, 'near', { greatReportNearby: true });
    const fan = await seedPerson(t, 'fan');
    const asked = await seedPerson(t, 'asked', THIN_ON);
    await favorite(fan, lake);
    await favorite(asked, lake);
    const reportId = await post(t, author, lake, { iceThickness: MIXED });
    expect(await queue(t)).toHaveLength(3);
    await edit(author, reportId, { iceThickness: measured(1.5) });
    await flush(t);
    expect(await heard(t, near)).toEqual([]);
    expect(await heard(t, fan)).toEqual([SILENT]);
    expect(await heard(t, asked)).toEqual([RINGS]);
  });

  test.each([
    ['corrected upward', measured(5), {}],
    ['a thicker reading added', measured(1, 5), { detail: SPOT }],
  ])(
    'no longer thin throughout (%s): ordinary news to a favorite, none to who asked for thin ice',
    async (_, iceThickness, mark) => {
      const t = harness();
      const lake = await seedLake(t);
      const author = await seedPerson(t, 'author');
      const near = await seedPerson(t, 'near', { ...THIN_ON, greatReportNearby: true });
      const fan = await seedPerson(t, 'fan');
      await favorite(fan, lake);
      const reportId = await post(t, author, lake, { iceThickness: measured(1) });
      await edit(author, reportId, { iceThickness });
      await flush(t);
      expect(await heard(t, near)).toEqual([]);
      expect(await heard(t, fan)).toEqual([{ ...NEWS, ...mark }]);
    },
  );

  test('switched off in the window: nothing goes', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const near = await seedPerson(t, 'near', THIN_ON);
    const great = await seedPerson(t, 'great', { greatReportNearby: true });
    const fan = await seedPerson(t, 'fan', {}, { cachedIsochrones: {} });
    await favorite(fan, lake);
    await post(t, author, lake, { iceThickness: measured(1.5) });
    await post(t, author, await seedLake(t, 'Otter Pond'), { iceThickness: MIXED });
    expect((await queue(t)).map((r) => r.kind).sort()).toEqual(['favorite', 'great', 'thin']);
    const off = (p: Person, prefs: Partial<Prefs>) =>
      p.as.mutation(api.profiles.setNotificationPrefs, { prefs });
    await off(near, { thinIceReport: false });
    await off(great, { greatReportNearby: false });
    await off(fan, { favoriteReport: false });
    await flush(t);
    for (const person of [near, great, fan]) expect(await heard(t, person)).toEqual([]);
  });

  test('taken down in the window: thin ice is not announced on a hidden report', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const near = await seedPerson(t, 'near', THIN_ON);
    const reportId = await post(t, author, lake, { iceThickness: measured(1.5) });
    await t.run((ctx) => ctx.db.patch(reportId, { moderationStatus: 'hidden' }));
    await flush(t);
    expect(await heard(t, near)).toEqual([]);
  });

  test('taken down in the window, on a favorite: in the bell as before, never as thin ice', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const asked = await seedPerson(t, 'asked', THIN_ON);
    const only = await seedPerson(t, 'only', { ...THIN_ON, favoriteReport: false });
    await favorite(asked, lake);
    await favorite(only, lake);
    const reportId = await post(t, author, lake, { iceThickness: measured(1.5) });
    await t.run((ctx) => ctx.db.patch(reportId, { moderationStatus: 'hidden' }));
    await flush(t);
    expect(await heard(t, asked)).toEqual([{ ...NEWS, push: false }]);
    expect(await heard(t, only)).toEqual([]);
  });

  test('deleted and posted again thin: judged by the one that stands', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const fan = await seedPerson(t, 'fan');
    const asked = await seedPerson(t, 'asked', THIN_ON);
    await favorite(fan, lake);
    await favorite(asked, lake);
    const first = await post(t, author, lake, { iceThickness: measured(5) });
    await author.as.mutation(api.reports.remove, { reportId: first });
    vi.setSystemTime(NOW + 1000);
    await post(t, author, lake, { iceThickness: measured(1.5) });
    await flush(t);
    expect(await heard(t, fan)).toEqual([{ ...SILENT, title: '2 new reports on Loon Pond' }]);
    expect(await heard(t, asked)).toEqual([RINGS]);
  });

  test('a deleted Don’t go doesn’t ring for the thin one that stands', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    const first = await post(t, author, lake, {
      iceThickness: measured(1),
      suitability: 'dont_go',
    });
    await author.as.mutation(api.reports.remove, { reportId: first });
    vi.setSystemTime(NOW + 1000);
    await post(t, author, lake, { iceThickness: measured(1.5) });
    await flush(t);
    expect(await heard(t, fan)).toEqual([{ ...SILENT, title: '2 new reports on Loon Pond' }]);
  });

  test('a deleted great report doesn’t announce great ice beside a thin one, and its thin spot is no mark', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const otter = await seedLake(t, 'Otter Pond');
    const author = await seedPerson(t, 'author');
    const near = await seedPerson(t, 'near', { greatReportNearby: true });
    const gone = await post(t, author, lake, { iceThickness: measured(5) });
    const thinned = await post(t, author, lake, { iceThickness: MIXED });
    await author.as.mutation(api.reports.remove, { reportId: gone });
    await edit(author, thinned, { iceThickness: measured(1.5) });
    const spot = await post(t, author, otter, { iceThickness: MIXED });
    vi.setSystemTime(NOW + 1000);
    await post(t, author, otter, { iceThickness: measured(5) });
    await author.as.mutation(api.reports.remove, { reportId: spot });
    await flush(t);
    expect(await heard(t, near)).toEqual([{ ...GREAT, title: '2 great reports on Otter Pond' }]);
  });
});

describe('an edit after the notice went', () => {
  test('the bell follows the readings both ways, and nobody is told again', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const near = await seedPerson(t, 'near', { greatReportNearby: true });
    const asked = await seedPerson(t, 'asked', THIN_ON);
    const reportId = await post(t, author, lake, { iceThickness: measured(5) });
    const thinId = await post(t, author, await seedLake(t, 'Otter Pond'), {
      iceThickness: measured(1.5),
    });
    await flush(t);
    await edit(author, reportId, { iceThickness: measured(1.5) });
    await edit(author, thinId, { iceThickness: measured(4) });
    expect(await queue(t)).toEqual([]);
    expect(await heard(t, near)).toMatchObject([
      { title: 'New report on Loon Pond', detail: 'Thin ice: 1.5″' },
    ]);
    expect(await heard(t, asked)).toMatchObject([{ title: 'New report on Otter Pond' }]);
  });

  test('a hidden report’s readings are not shown', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    const reportId = await post(t, author, lake, { iceThickness: measured(1.5) });
    await flush(t);
    await t.run((ctx) => ctx.db.patch(reportId, { moderationStatus: 'hidden' }));
    expect((await heard(t, fan))[0]?.detail).toBeUndefined();
  });
});

describe('the digest', () => {
  test('keeps thin reports and marks their lakes, a single thin spot included', async () => {
    const t = harness();
    const author = await seedPerson(t, 'author');
    const reader = await seedPerson(t, 'reader', { nearbyReportDigest: true });
    await post(t, author, await seedLake(t, 'Heron Lake'), { iceThickness: measured(6) });
    await post(t, author, await seedLake(t, 'Otter Pond'), { iceThickness: MIXED });
    // The thin one, then a thicker one on the same lake: the lake is still marked.
    const thin = await seedLake(t);
    await post(t, author, thin, { iceThickness: measured(1.5) });
    vi.setSystemTime(NOW + 1000);
    await post(t, author, thin, { iceThickness: measured(5) });
    await flush(t);
    const [digest, ...rest] = await heard(t, reader);
    expect(rest).toEqual([]);
    expect(digest).toMatchObject({
      type: 'nearby_report_digest',
      title: '4 new reports near you across 3 lakes',
      push: true,
    });
    const lakes = digest?.detail?.split(' · ') ?? [];
    expect([...lakes].sort()).toEqual([
      'Heron Lake',
      'Loon Pond (thin ice)',
      'Otter Pond (thin ice)',
    ]);
    expect(lakes[2]).toBe('Heron Lake');
  });

  test('two rows for one lake keep the mark', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const reader = await seedPerson(t, 'reader', { nearbyReportDigest: true });
    await post(t, author, lake, { iceThickness: measured(5) });
    // A row already due takes no more, so the next report starts a second.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('notificationQueue').collect()) {
        await ctx.db.patch(row._id, { flushAfter: NOW - 1 });
      }
    });
    vi.setSystemTime(NOW + 1000);
    await post(t, author, lake, { iceThickness: measured(1.5) });
    expect(await queue(t)).toHaveLength(2);
    await flush(t);
    expect(await heard(t, reader)).toMatchObject([
      { title: '2 new reports near you on Loon Pond', detail: 'Thin ice: 1.5″' },
    ]);
  });
});

describe('a mark whose newest thin report changes', () => {
  const twoThinThenThick = async (t: T) => {
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const ids = [];
    for (const [i, inches] of [1.5, 1, 5].entries()) {
      vi.setSystemTime(NOW + i * 1000);
      ids.push(await post(t, author, lake, { iceThickness: measured(inches) }));
    }
    return { author, lake, ids: ids as [Id<'reports'>, Id<'reports'>, Id<'reports'>] };
  };

  test('a digest keeps its lake’s mark while another report is still thin, before it goes and after', async () => {
    const t = harness();
    const reader = await seedPerson(t, 'reader', { nearbyReportDigest: true });
    const { author, ids } = await twoThinThenThick(t);
    await edit(author, ids[1], { iceThickness: measured(6) });
    await flush(t);
    expect((await heard(t, reader))[0]?.detail).toBe('Thin ice: 1.5″');
    await edit(author, ids[0], { iceThickness: measured(6) });
    expect((await heard(t, reader))[0]?.detail).toBeUndefined();
  });

  test('a favorite’s row does too', async () => {
    const t = harness();
    const reader = await seedPerson(t, 'reader');
    const lake = await seedLake(t);
    await favorite(reader, lake);
    const author = await seedPerson(t, 'author');
    const ids: Id<'reports'>[] = [];
    for (const [i, inches] of [1.5, 1, 5].entries()) {
      vi.setSystemTime(NOW + i * 1000);
      ids.push(await post(t, author, lake, { iceThickness: measured(inches) }));
    }
    await flush(t);
    await edit(author, ids[1] as Id<'reports'>, { iceThickness: measured(6) });
    expect((await heard(t, reader))[0]?.detail).toBe('Thin ice: 1.5″');
  });

  test('two rows for one lake join their marks, the newer first', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const reader = await seedPerson(t, 'reader', { nearbyReportDigest: true });
    const first = await post(t, author, lake, { iceThickness: measured(1.5) });
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('notificationQueue').collect()) {
        await ctx.db.patch(row._id, { flushAfter: NOW - 1 });
      }
    });
    vi.setSystemTime(NOW + 1000);
    const second = await post(t, author, lake, { iceThickness: measured(1) });
    await flush(t);
    const [row] = await t.run((ctx) => ctx.db.query('notifications').collect());
    expect(row?.payload.bodies[0].thinReportIds).toEqual([second, first]);
    await edit(author, second, { iceThickness: measured(6) });
    expect((await heard(t, reader))[0]?.detail).toBe('Thin ice: 1.5″');
  });

  test(`a mark remembers ${MARK_REPORT_IDS} reports at most, a late one last`, async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const reader = await seedPerson(t, 'reader');
    const ids: Id<'reports'>[] = [];
    for (let i = 0; i < MARK_REPORT_IDS + 1; i++) {
      ids.push(await post(t, author, lake, { iceThickness: measured(1) }));
    }
    const enqueue = (reportId: Id<'reports'>, reportAt: number) =>
      t.run((ctx) =>
        enqueueReportNotice(ctx, {
          userId: reader.id,
          waterBodyId: lake,
          reportId,
          kind: 'digest',
          type: 'nearby_report_digest',
          flushAfter: NOW + 60_000,
          now: NOW,
          reportAt,
          thinIce: true,
        }),
      );
    const [late, ...rest] = ids as [Id<'reports'>, ...Id<'reports'>[]];
    await enqueue(rest[0] as Id<'reports'>, NOW + 1);
    await enqueue(late, NOW);
    const mine = async () => (await queue(t)).find((r) => r.userId === reader.id)?.thinReportIds;
    expect(await mine()).toEqual([rest[0], late]);
    for (const [i, id] of rest.slice(1).entries()) await enqueue(id, NOW + 2 + i);
    expect(await mine()).toEqual([...rest].reverse());
  });
});

describe('what it costs', () => {
  test('a notice about reports too large to read back is delivered, and rings: not all are known to be thin', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const second = await seedPerson(t, 'second'); // one person can't post this many in a day
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    const other = await seedLake(t, 'Heron Lake');
    await favorite(fan, other);
    // An ordinary notice first, so the giant one meets a batch already under way.
    await post(t, author, other, { iceThickness: measured(5) });
    const ids: Id<'reports'>[] = [];
    for (let i = 0; i < REPORT_NOTICE_IDS; i++) {
      vi.setSystemTime(NOW + (i + 1) * 1000);
      ids.push(await post(t, i % 2 ? author : second, lake, { iceThickness: measured(1.5) }));
    }
    for (const id of ids) {
      await t.run((ctx) => ctx.db.patch(id, { notes: 'x'.repeat(900_000) }));
    }
    // Only the reader's: the authors' notices of each other's reports aren't what is asked here.
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('notificationQueue').collect()) {
        if (row.userId !== fan.id) await ctx.db.delete(row._id);
      }
    });
    // Past the quiet window: both are due.
    vi.setSystemTime(NOW + 10 * 60_000);
    // The continuations, by hand.
    for (let i = 0; i < 5 && (await queue(t)).length > 0; i++) {
      await t.mutation(internal.notifications.flushNotificationQueue, {});
    }
    expect(await queue(t)).toEqual([]);
    const rows = (await t.run((ctx) => ctx.db.query('notifications').collect())).filter(
      (r) => r.userId === fan.id,
    );
    expect(rows).toHaveLength(2);
    const giant = rows.find((r) => r.payload.waterBodyId === lake);
    expect(giant).toMatchObject({ type: 'favorite_report', payload: { count: REPORT_NOTICE_IDS } });
    expect(giant?.payload).not.toHaveProperty('quiet');
    expect(giant?.payload.thinReportIds).toHaveLength(MARK_REPORT_IDS);
  });

  test('a full notice of reports at every cap is read back whole, and says what all of them do', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const second = await seedPerson(t, 'second');
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    const note = '冰'.repeat(REPORT_CHIP_NOTE_MAX_CHARS);
    const chips = <K extends string>(type: K) =>
      Array.from({ length: REPORT_MAX_CHIPS_PER_FIELD }, () => ({ type, note }));
    for (let i = 0; i < REPORT_NOTICE_IDS; i++) {
      vi.setSystemTime(NOW + (i + 1) * 1000);
      await post(t, i % 2 ? author : second, lake, {
        iceThickness: {
          readings: Array.from({ length: REPORT_MAX_READINGS }, () => ({
            method: 'measured',
            valueCm: 3,
            note,
          })),
        },
        iceTypes: chips('black_ice'),
        surfaceTags: chips('glass'),
        notes: '冰'.repeat(REPORT_NOTES_MAX_CHARS),
      });
    }
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('notificationQueue').collect()) {
        if (row.userId !== fan.id) await ctx.db.delete(row._id);
      }
    });
    vi.setSystemTime(NOW + 10 * 60_000);
    await t.mutation(internal.notifications.flushNotificationQueue, {});
    const [row] = await t.run((ctx) => ctx.db.query('notifications').collect());
    expect(row?.payload).toMatchObject({ count: REPORT_NOTICE_IDS, quiet: true });
  });

  test.each([
    ['many of them', OTHER_REPORTS_READ + 2, 0],
    // Three lakes with six near the document limit each would be past what one read may take.
    ['enormous ones', 12, 900_000],
  ])(
    'a bell full of corrected marks reads a bounded number of them, and opens: %s',
    async (_, lakes, size) => {
      const t = harness();
      const author = await seedPerson(t, 'author');
      const near = await seedPerson(t, 'near', { nearbyReportDigest: true });
      const model = await post(t, author, await seedLake(t));
      // Copied from one posted report: one person can't post this many in a day.
      const report = (waterBodyId: Id<'waterBodies'>, inches: number, notes = '') =>
        t.run(async (ctx) => {
          const { _id, _creationTime, ...rest } = (await ctx.db.get(model)) as Doc<'reports'>;
          return ctx.db.insert('reports', {
            ...rest,
            waterBodyId,
            iceThickness: measured(inches),
            notes,
          });
        });
      const bodies: object[] = [];
      for (let i = 0; i < lakes; i++) {
        const lake = await seedLake(t, `Pond ${i}`);
        bodies.push({
          waterBodyId: lake,
          reportId: await report(lake, 5),
          count: 2,
          thinReportIds: [
            await report(lake, i === 0 || i === lakes - 1 ? 1.5 : 5, 'x'.repeat(size)),
          ],
        });
      }
      await t.run(async (ctx) => {
        await ctx.db.insert('notifications', {
          userId: near.id,
          type: 'nearby_report_digest',
          payload: { bodies, totalCount: 2 * lakes, coalesceKey: 'k' },
          createdAt: NOW,
        });
      });
      const { page } = await near.as.query(api.notifications.list, {
        paginationOpts: { numItems: 20, cursor: null },
        knows: ['nearby_report_digest'],
      } as never);
      const lines = (page[0] as unknown as { bodies: { thinIce?: unknown }[] }).bodies;
      expect(lines).toHaveLength(lakes);
      expect(lines[0]).toHaveProperty('thinIce');
      expect(lines[lakes - 1]).not.toHaveProperty('thinIce');
    },
  );

  test('a full page of people who all asked for everything stays inside one transaction', async () => {
    // The harness holds each mutation to Convex's own limits, so a page that read too much would throw.
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const model = await seedPerson(t, 'model', {
      ...THIN_ON,
      nearbyReportDigest: true,
      greatReportNearby: true,
    });
    await t.run(async (ctx) => {
      const profile = await ctx.db.get(model.id);
      if (!profile) throw new Error('no profile');
      const { _id, _creationTime, ...rest } = profile;
      for (let i = 0; i < 197; i++) {
        const name = `person${i}`;
        const userId = await ctx.db.insert('profiles', {
          ...rest,
          clerkUserId: name,
          username: name,
        });
        // Half have the lake as a favorite, which brings it to them instead.
        if (i % 2 === 0) {
          await ctx.db.insert('waterBodyFavorites', { userId, waterBodyId: lake, createdAt: NOW });
        }
      }
    });
    await post(t, author, lake, { iceThickness: measured(1.5) });
    const kinds = (await queue(t)).map((r) => r.kind);
    expect(kinds.filter((k) => k === 'digest')).toHaveLength(198);
    expect(kinds.filter((k) => k === 'favorite')).toHaveLength(99);
    expect(kinds.filter((k) => k === 'thin')).toHaveLength(99);
    expect(kinds.filter((k) => k === 'great')).toHaveLength(0);
  });
});

describe('what stays as it was', () => {
  test('a removed lake pages no one, thin or thick', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const fan = await seedPerson(t, 'fan', { ...THIN_ON, greatReportNearby: true });
    await favorite(fan, lake);
    const ids = [
      await post(t, author, lake, { iceThickness: measured(1.5) }),
      await post(t, author, lake, { iceThickness: measured(5) }),
    ];
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('notificationQueue').collect()) {
        await ctx.db.delete(row._id);
      }
      await ctx.db.patch(lake, { removedAt: NOW });
    });
    for (const reportId of ids) {
      expect(
        await t.mutation(internal.notifications.fanOutNearbyNotifications, { reportId }),
      ).toEqual({ stopped: 'body_not_active' });
    }
    expect(await queue(t)).toEqual([]);
  });

  test('a row queued before notices kept their reports is judged on the one it names', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const fan = await seedPerson(t, 'fan');
    await favorite(fan, lake);
    await post(t, author, lake, { iceThickness: measured(1.5) });
    await t.run(async (ctx) => {
      for (const row of await ctx.db.query('notificationQueue').collect()) {
        await ctx.db.patch(row._id, { reportIds: undefined });
      }
    });
    await flush(t);
    expect(await heard(t, fan)).toEqual([SILENT]);
  });

  test('a report with no thickness tells everyone as before', async () => {
    const t = harness();
    const lake = await seedLake(t);
    const author = await seedPerson(t, 'author');
    const fan = await seedPerson(t, 'fan', { greatReportNearby: true });
    await favorite(fan, lake);
    await post(t, author, lake);
    await flush(t);
    expect(await heard(t, fan)).toEqual([GREAT, NEWS]);
  });
});
