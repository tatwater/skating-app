/**
 * **A lake cam keeps its lake active through the July rollover** (D740), by core's `cameraHoldsLake`:
 * the July pass, its dry run and the console's Standing tab, and what a camera never does.
 */

import { MAX_LAKE_CAMS_PER_BODY, seasonStartMs } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { camsHoldingLake, HOLDING_CAMS_READ } from './lib/lakeCams/rows';
import { syncMapRowOfBody } from './lib/mapRows';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const SEASON = 2027;
const DAY = 86_400_000;
/** The morning the July pass runs. */
const JULY = seasonStartMs(SEASON) + 3 * DAY;
const OCTOBER = Date.UTC(2026, 9, 14, 16);

beforeEach(() => {
  vi.useFakeTimers({ now: JULY });
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const lake = (t: T, name: string, over: Partial<Doc<'waterBodies'>> = {}) =>
  t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond',
      source: 'osm',
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [-73.1, 44.4],
            [-72.9, 44.4],
            [-72.9, 44.6],
            [-73.1, 44.4],
          ],
        ],
      },
      bbox: { minLat: 44.4, minLng: -73.1, maxLat: 44.6, maxLng: -72.9 },
      centroid: { lat: 44.5, lng: -73 },
      dedupStatus: 'clean',
      createdAt: 1,
      ...over,
    }),
  );

type Row = Omit<Doc<'lakeCams'>, '_id' | '_creationTime'>;
type Seen = Partial<Pick<Doc<'lakeCamStates'>, 'confirmedAt' | 'changedAt' | 'lastSeenAt'>>;
/** A picture camera we may show, last seen as `seen` says. */
const cam = (t: T, waterBodyId: Id<'waterBodies'>, over: Partial<Row> = {}, seen: Seen = {}) =>
  t.run(async (ctx) => {
    const cameraId = await ctx.db.insert('lakeCams', {
      waterBodyId,
      name: 'The resort',
      source: { kind: 'still', from: 'address', url: 'https://resort.example/cam.jpg' },
      pageUrl: 'https://resort.example/webcam',
      permission: { basis: 'none_found_against', lookedAt: 1 },
      createdAt: 1,
      updatedAt: 1,
      ...over,
    });
    if (Object.keys(seen).length > 0) await ctx.db.insert('lakeCamStates', { cameraId, ...seen });
    return cameraId;
  });
const LINK: Partial<Row> = {
  source: { kind: 'link' },
  permission: { basis: 'link_only', lookedAt: 1 },
};

const roll = (t: T, apply: boolean) =>
  t.action(internal.standing.runStandingRollover, { season: SEASON, ...(apply ? { apply } : {}) });
const dormantNames = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.query('waterBodies').collect())
      .filter((b) => b.dormant !== undefined)
      .map((b) => b.name)
      .sort(),
  );
/** What the Standing tab reads for one lake. */
async function tab(t: T, waterBodyId: Id<'waterBodies'>) {
  await t.run(async (ctx) => {
    if ((await ctx.db.query('profiles').first()) !== null) return;
    await ctx.db.insert('profiles', {
      clerkUserId: 'staff',
      displayName: 'Staff Person',
      username: 'staff',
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
      dateOfBirth: 0,
      reputationPoints: 0,
      role: 'admin',
      status: 'active',
      createdAt: 1,
    });
  });
  return t.withIdentity({ subject: 'staff' }).query(api.standing.retentionForBody, { waterBodyId });
}

describe('the July pass', () => {
  test('keeps a lake by a camera skaters can find, and by no other; its dry run says the same', async () => {
    const t = harness();
    const dark = { changedAt: JULY - 100 * DAY };
    const yearDark = { changedAt: JULY - 400 * DAY };
    await cam(t, await lake(t, 'kept: dark since March'), {}, dark);
    await cam(t, await lake(t, 'kept: a stream'), {}, { confirmedAt: JULY - 100 * DAY });
    await cam(t, await lake(t, 'kept: a link'), LINK);
    await cam(t, await lake(t, 'kept: terms say link only'), {
      permission: undefined,
      ownerNo: { how: 'terms', at: 1 },
    });
    const mixed = await lake(t, 'kept: one of two');
    await cam(t, mixed, {}, yearDark);
    await cam(t, mixed, {}, dark);

    await cam(
      t,
      await lake(t, 'owner had it taken down'),
      { ownerNo: { how: 'asked', at: 1 } },
      dark,
    );
    await cam(
      t,
      await lake(t, 'staff hid it'),
      { hidden: { reason: 'shows_a_home', at: 1 } },
      dark,
    );
    await cam(t, await lake(t, 'dark for a year'), {}, yearDark);
    await cam(t, await lake(t, 'never seen working'));
    await cam(t, await lake(t, 'a link said off'), { ...LINK, saidOff: { at: 1 } });
    await lake(t, 'no camera');

    const counts = { demoted: 6, retained: 5, failed: 0, retainedBy: { put_in: 0, lake_cam: 5 } };
    expect(await roll(t, false)).toMatchObject(counts);
    expect(await dormantNames(t)).toEqual([]);
    expect(await roll(t, true)).toMatchObject(counts);
    expect(await dormantNames(t)).toEqual([
      'a link said off',
      'dark for a year',
      'never seen working',
      'no camera',
      'owner had it taken down',
      'staff hid it',
    ]);
  });

  test('a lake is judged by the cameras it has now', async () => {
    const t = harness();
    const from = await lake(t, 'from');
    const to = await lake(t, 'to');
    const cameraId = await cam(t, from, LINK);
    await t.run((ctx) => ctx.db.patch(cameraId, { waterBodyId: to }));
    expect(await roll(t, true)).toMatchObject({ demoted: 1, retained: 1 });
    expect(await dormantNames(t)).toEqual(['from']);
  });

  test('a camera wakes no dormant lake, and brings back none that was removed', async () => {
    const t = harness();
    const dormant = { since: 5, reason: 'inactive' as const };
    const asleep = await lake(t, 'asleep', { dormant });
    const removed = await lake(t, 'removed', { removedAt: 5, removalReason: 'other' });
    await t.run(async (ctx) => {
      for (const id of [asleep, removed]) {
        await syncMapRowOfBody(ctx, (await ctx.db.get(id)) as Doc<'waterBodies'>);
      }
    });
    const added = await t.mutation(internal.lakeCamsLoad.addMissing, {
      cameras: [asleep, removed].map((waterBodyId, i) => ({
        key: `marina-${i}`,
        waterBodyId,
        name: 'The marina',
        source: { kind: 'link' as const },
        pageUrl: `https://marina.example/${i}`,
        permission: { basis: 'link_only' as const, lookedAt: 1 },
      })),
    });
    expect(added.map((a) => a.did)).toEqual(['added', 'added']);
    expect(await roll(t, true)).toMatchObject({ demoted: 0, retained: 0 });
    expect(await t.run((ctx) => ctx.db.get(asleep))).toMatchObject({ dormant });
    expect(await t.run((ctx) => ctx.db.get(removed))).toMatchObject({ removedAt: 5 });
  });
});

test('ahead of July, the dry run and the console both answer as of 1 July', async () => {
  vi.setSystemTime(OCTOBER);
  const t = harness();
  // Both worked within the year by October. By July only one will have.
  const lapsing = await lake(t, 'lapsing');
  await cam(t, lapsing, {}, { changedAt: OCTOBER - 300 * DAY });
  const holding = await lake(t, 'holding');
  await cam(t, holding, {}, { changedAt: OCTOBER - 10 * DAY });
  await cam(t, holding, LINK);
  await cam(t, holding, { ...LINK, hidden: { reason: 'gone_for_good', at: 1 } });
  expect(await roll(t, false)).toMatchObject({ demoted: 1, retainedBy: { lake_cam: 1 } });
  expect(await tab(t, lapsing)).toMatchObject({ lakeCams: 0, lakeCamKeeps: false });
  expect(await tab(t, holding)).toMatchObject({
    lakeCams: 2,
    lakeCamsCapped: false,
    lakeCamKeeps: true,
  });
});

test('a camera whose year runs out during the pass keeps its lake, as the dry run said', async () => {
  const t = harness();
  const id = await lake(t, 'seen last July 10');
  await cam(t, id, {}, { changedAt: seasonStartMs(SEASON - 1) + 9 * DAY });
  vi.setSystemTime(seasonStartMs(SEASON) - 30 * DAY);
  expect(await roll(t, false)).toMatchObject({ demoted: 0, retainedBy: { lake_cam: 1 } });
  vi.setSystemTime(seasonStartMs(SEASON) + 12 * DAY);
  expect(await roll(t, true)).toMatchObject({ demoted: 0, retainedBy: { lake_cam: 1 } });
});

describe('what it reads', () => {
  const spent = (t: T, id: Id<'waterBodies'>) =>
    t.run(async (ctx) => {
      const used = async () => {
        const m = await ctx.meta.getTransactionMetrics();
        return [m.databaseQueries.used, m.documentsRead.used] as const;
      };
      const before = await used();
      const { keeps } = await camsHoldingLake(ctx, id, SEASON);
      const after = await used();
      return { keeps, ranges: after[0] - before[0], documents: after[1] - before[1] };
    });

  test('one range for a lake with no camera, and one more range for each it has', async () => {
    const t = harness();
    const none = await lake(t, 'none');
    const full = await lake(t, 'full');
    for (let i = 0; i < MAX_LAKE_CAMS_PER_BODY; i++) await cam(t, full, {}, { changedAt: 1 });
    expect(await spent(t, none)).toMatchObject({ keeps: false, ranges: 1 });
    expect(await spent(t, full)).toEqual({ keeps: false, ranges: 25, documents: 48 });
  });

  test('a lake with more cameras than it reads is kept, and one at the most can still go dormant', async () => {
    const t = harness();
    const most = await lake(t, 'most');
    for (let i = 0; i < HOLDING_CAMS_READ; i++) await cam(t, most, {}, { changedAt: 1 });
    const past = await lake(t, 'past');
    for (let i = 0; i <= HOLDING_CAMS_READ; i++) await cam(t, past, {}, { changedAt: 1 });
    expect(await tab(t, past)).toMatchObject({
      lakeCams: 0,
      lakeCamsCapped: true,
      lakeCamKeeps: true,
    });
    expect(await roll(t, true)).toMatchObject({
      demoted: 1,
      failed: 0,
      retainedBy: { lake_cam: 1 },
    });
    expect(await dormantNames(t)).toEqual(['most']);
  });
});
