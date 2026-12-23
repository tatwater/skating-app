import {
  type AccidentInput,
  describeNotification,
  NOTIFICATION_PREF_DEFAULTS,
  NOTIFICATION_TYPES,
} from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { api, internal } from '../convex/_generated/api';
import type { Doc, Id } from '../convex/_generated/dataModel';
import { bodyWeatherCell } from '../convex/lib/sampling';
import schema from '../convex/schema';

/**
 * What the accident suites (D503) share: a lake, people around it, a report of someone going through, and
 * each person's bell read the way the app and the push sender read it. Everyone and everywhere is made up.
 */

const modules = import.meta.glob('../convex/**/*.*s');
export const harness = () => convexTest(schema, modules);
export type T = ReturnType<typeof harness>;

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** Saturday, January 16, 2027, noon in the lakes' zone. */
export const NOW = Date.UTC(2027, 0, 16, 17);
/** When every report here says its author came off the ice, unless it says otherwise. */
export const OFF_ICE = NOW - 3 * HOUR;

const square = (minLng: number, maxLng: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [minLng, 0],
      [maxLng, 0],
      [maxLng, 1],
      [minLng, 1],
      [minLng, 0],
    ],
  ],
});
export const SQUARE = square(0, 1);

type Prefs = Doc<'profiles'>['notificationPrefs'];

/** Someone with a phone that takes pushes, in the lake's 30-minute band, their switches at the defaults. */
export async function seedPerson(
  t: T,
  subject: string,
  prefs: Partial<Prefs> = {},
  over: Partial<Doc<'profiles'>> = {},
) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject.toLowerCase(),
      homeCoord: { lat: 0.5, lng: 0.5 },
      cachedIsochrones: { band30: SQUARE },
      outerRadiusMeters: 50_000,
      driveTimePrefMinutes: 60,
      allRadiusMinutes: 30,
      greatRadiusMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS, ...prefs },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member',
      status: 'active',
      createdAt: NOW,
      ...over,
    }),
  );
  const as = t.withIdentity({ subject });
  await as.mutation(api.pushTokens.register, {
    token: `ExponentPushToken[${subject}]`,
    platform: 'android',
  });
  return { id, as };
}
export type Person = Awaited<ReturnType<typeof seedPerson>>;

/** Nowhere near: a home in another part of the world. */
export const FAR = { homeCoord: { lat: 40, lng: 40 }, cachedIsochrones: {} } as const;
/** Outside both drawn bands and inside the outer ring, which is the farthest band there is. */
export const HOUR_AND_A_HALF = { cachedIsochrones: {} } as const;
/** No home set. */
export const HOMELESS = { homeCoord: undefined, cachedIsochrones: undefined } as const;

export async function seedLake(
  t: T,
  name = 'Example Pond',
  over: Partial<Doc<'waterBodies'>> = {},
): Promise<Id<'waterBodies'>> {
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
      ...over,
    }),
  );
}

/** Put a lake on this clock, as the weather filed for it says. */
export async function seedClock(t: T, lake: Id<'waterBodies'>, timeZone: string): Promise<void> {
  await t.run(async (ctx) => {
    const body = await ctx.db.get(lake);
    if (body === null) throw new Error('no such lake');
    await ctx.db.insert('weatherDays', {
      cellKey: bodyWeatherCell(body, 'browse').key,
      tier: 'browse',
      dayMs: Date.UTC(2027, 0, 15),
      localDate: '2027-01-15',
      source: 'forecast',
      hours: 24,
      freezingDegreeHours: 0,
      thawDegreeHours: 0,
      fetchedAt: NOW,
      timeZone,
    });
  });
}

/** A bay of `lake`, drawn over all of it. */
export async function seedBay(
  t: T,
  waterBodyId: Id<'waterBodies'>,
  by: Id<'profiles'>,
  name = 'Example Bay',
): Promise<Id<'waterBodySubAreas'>> {
  return t.run((ctx) =>
    ctx.db.insert('waterBodySubAreas', {
      waterBodyId,
      name,
      searchText: name,
      polygon: SQUARE,
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      centroid: { lat: 0.5, lng: 0.5 },
      surfaceAreaSqM: 1e8,
      displayScore: 1,
      minVisibleZoom: 10,
      createdByUserId: by,
      createdAt: NOW,
      updatedAt: NOW,
    }),
  );
}

/** The report every suite starts from: the author went in, and all else is left blank. */
export const WENT_IN: AccidentInput = { who: ['me'] };

export const reportArgs = (waterBodyId: Id<'waterBodies'>, over: Record<string, unknown> = {}) => ({
  waterBodyId,
  skateEndTime: OFF_ICE,
  surfaceTags: ['glass'],
  suitability: 'experienced_only',
  skateQuality: 'great',
  accident: WENT_IN,
  ...over,
});

/** Post a report and run its distance fan-out, as the scheduler does. The accident's alert is not decided. */
export async function post(
  author: Person,
  waterBodyId: Id<'waterBodies'>,
  over: Record<string, unknown> = {},
): Promise<Id<'reports'>> {
  return author.as.mutation(api.reports.create, reportArgs(waterBodyId, over) as never);
}

/** Edit it as the sheet does: the whole report again. */
export const edit = (author: Person, reportId: Id<'reports'>, over: Record<string, unknown> = {}) =>
  author.as.mutation(api.reports.update, {
    reportId,
    skateEndTime: OFF_ICE,
    iceTypes: [],
    surfaceTags: ['glass'],
    suitability: 'experienced_only',
    skateQuality: 'great',
    ...over,
  } as never);

/** A pin on the ice, `east` meters from the middle of the lake. */
export const pinArgs = (over: Record<string, unknown> = {}, east = 0) => ({
  type: 'thin_ice' as const,
  geometryKind: 'point_radius' as const,
  geometry: { type: 'Point' as const, coordinates: [0.5 + east / 111_320, 0.5] },
  radiusMeters: 40,
  ...over,
});

export const reportOf = async (t: T, id: Id<'reports'>): Promise<Doc<'reports'>> => {
  const row = await t.run((ctx) => ctx.db.get(id));
  if (row === null) throw new Error('report vanished');
  return row;
};
export const rowsOf = (t: T) => t.run((ctx) => ctx.db.query('notificationQueue').collect());

/** What one person's bell says, by title, and whether each row rings their phone. */
export async function heard(t: T, person: Person) {
  const { page } = await person.as.query(api.notifications.list, {
    paginationOpts: { numItems: 20, cursor: null },
    knows: [...NOTIFICATION_TYPES],
  });
  const out: { type: string; title: string; push: boolean }[] = [];
  for (const view of page) {
    const [row] = await t.query(internal.notificationDelivery.loadForDelivery, {
      notificationIds: [view.id as Id<'notifications'>],
    });
    out.push({
      type: view.type,
      title: describeNotification(view).title,
      push: (row?.push?.length ?? 0) > 0,
    });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

export const favorite = (person: Person, waterBodyId: Id<'waterBodies'>) =>
  person.as.mutation(api.waterBodyFavorites.toggle, { waterBodyId });
