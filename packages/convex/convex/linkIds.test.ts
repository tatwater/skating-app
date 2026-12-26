import { convexTest } from 'convex-test';
import { describe, expect, test } from 'vitest';
import { api } from './_generated/api';
import type { Id, TableNames } from './_generated/dataModel';
import schema from './schema';

/**
 * The four queries that read an id straight out of a link: `/water/$id`, `/report/$id`,
 * `/hazard/$id` and `/bounty/$id`. A link is text anyone can mistype, cut short or paste into the
 * wrong page, so each answers an id that isn't one with `null`, the page's "not found", rather than
 * refusing the call, which reaches the page as a crash.
 */

const modules = import.meta.glob('./**/*.*s');
const T0 = Date.UTC(2026, 0, 15, 17);

async function setup() {
  // Convex's real per-transaction limits, enforced: what passes here fits a deployment.
  const t = convexTest({ schema, modules, transactionLimits: true });
  const ids = await t.run(async (ctx) => {
    const author = await ctx.db.insert('profiles', {
      clerkUserId: 'author',
      displayName: 'author',
      username: 'author',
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
    });
    const waterBodyId = await ctx.db.insert('waterBodies', {
      name: 'Lake Morey',
      searchText: 'Lake Morey',
      type: 'lakePond',
      source: 'osm',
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
      dedupStatus: 'clean',
      createdAt: T0,
    });
    const reportId = await ctx.db.insert('reports', {
      authorId: author,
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
    });
    const hazardId = await ctx.db.insert('hazards', {
      waterBodyId,
      type: 'open_water',
      geometryKind: 'point_radius',
      geometry: { type: 'Point', coordinates: [0.5, 0.5] },
      radiusMeters: 30,
      bbox: { minLat: 0.4, minLng: 0.4, maxLat: 0.6, maxLng: 0.6 },
      createdByUserId: author,
      photoIds: [],
      status: 'active',
      moderationStatus: 'visible',
      firstReportedAt: T0,
      lastConfirmedAt: T0,
      confirmCount: 0,
      goneCount: 0,
      createdAt: T0,
    });
    const bountyId = await ctx.db.insert('bounties', {
      requesterId: author,
      waterBodyId,
      windowHours: 24,
      status: 'open',
      rewardPoints: 10,
      fulfillingReportIds: [],
      createdAt: T0,
      expiresAt: T0 + 86_400_000,
    });
    return { waterBodies: waterBodyId, reports: reportId, hazards: hazardId, bounties: bountyId };
  });
  return { t, ids, author: t.withIdentity({ subject: 'author' }) };
}

type Asker = Pick<Awaited<ReturnType<typeof setup>>['author'], 'query'>;
type Linked = keyof Awaited<ReturnType<typeof setup>>['ids'];

/** Each link's first read, and the id of what it found. */
const READS: Record<Linked, (as: Asker, id: string) => Promise<string | null>> = {
  waterBodies: async (as, id) => {
    const found = await as.query(api.waterBodies.get, { waterBodyId: id });
    return found?.available ? found.body._id : null;
  },
  reports: async (as, id) => (await as.query(api.reports.get, { reportId: id }))?._id ?? null,
  hazards: async (as, id) => (await as.query(api.hazards.get, { hazardId: id }))?._id ?? null,
  bounties: async (as, id) =>
    (await as.query(api.bounties.getDetail, { bountyId: id }))?._id ?? null,
};
const LINKED = Object.keys(READS) as Linked[];

/** Mistyped, cut short, emptied, or not an id at all. */
const MALFORMED = (id: string) => ['nonsense', '', id.slice(0, -4), `${id}x`, 'undefined', '🧊'];

describe.each(LINKED)('the id in a link to %s', (table) => {
  test('finds its row', async () => {
    const { ids, author } = await setup();
    expect(await READS[table](author, ids[table])).toBe(ids[table]);
  });

  test('is not found when it is malformed', async () => {
    const { ids, author } = await setup();
    for (const id of MALFORMED(ids[table])) {
      expect(await READS[table](author, id), id).toBeNull();
    }
  });

  test('is not found when it is another table’s id', async () => {
    const { ids, author } = await setup();
    for (const other of LINKED.filter((name) => name !== table)) {
      expect(await READS[table](author, ids[other]), other).toBeNull();
    }
  });

  test('is not found when its row is gone', async () => {
    const { t, ids, author } = await setup();
    await t.run((ctx) => ctx.db.delete(ids[table] as Id<TableNames>));
    expect(await READS[table](author, ids[table])).toBeNull();
  });
});

describe('signed out', () => {
  test('a report and a bounty stay closed, whatever the id; a lake and a hazard stay open', async () => {
    const { t, ids } = await setup();
    for (const table of ['reports', 'bounties'] as const) {
      expect(await READS[table](t, ids[table]), table).toBeNull();
      expect(await READS[table](t, 'nonsense'), table).toBeNull();
    }
    for (const table of ['waterBodies', 'hazards'] as const) {
      expect(await READS[table](t, ids[table]), table).toBe(ids[table]);
      expect(await READS[table](t, 'nonsense'), table).toBeNull();
    }
  });
});
