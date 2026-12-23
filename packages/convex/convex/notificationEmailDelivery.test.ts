/**
 * **The notification emails, delivered** (B08 §5): what `loadEmailDetails` reads for each email —
 * under the feed's rules for who and what may show, and its caps — and what `deliverBatch` does
 * with it: one REF per email, on the email's tags and in its send-log row, and `emailedAt` only
 * when Resend took it.
 */

import { NOTIFICATIONS_FLUSH_JOB } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  DIGEST_EMAIL_LAKES,
  DIGEST_EMAIL_LAKES_READ,
  DIGEST_EMAIL_REPORTS_PER_LAKE,
  DIGEST_SCAN_PER_LAKE,
  type NotificationEmailDetail,
} from './lib/notificationEmailDetail';
import { SEED_CLERK_PREFIX } from './lib/seedPeople';
import { EMAIL_DETAIL_CHUNK } from './notificationDelivery';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MIN = 60_000;
const HOUR = 60 * MIN;

const NOTIF_PREFS = {
  activityDetected: true,
  bountyRequest: true,
  hazardConfirmation: true,
  bountyAnswered: true,
  reportRated: true,
  reportCommented: true,
  contentFlagResolved: true,
  favoriteReport: true,
  nearbyReportDigest: true,
  greatReportNearby: false,
  moderatorDecision: true,
  supportEmailReceived: false,
};

async function seedUser(
  t: T,
  subject: string,
  over: Partial<Doc<'profiles'>> & { email?: string } = {},
): Promise<Id<'profiles'>> {
  return await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: Date.now(),
      ...over,
    }),
  );
}

async function seedLake(t: T, name: string, over: Record<string, unknown> = {}) {
  return (await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond',
      source: 'osm',
      dedupStatus: 'clean',
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [0, 1],
            [1, 1],
            [0, 0],
          ],
        ],
      },
      centroid: { lat: 0.5, lng: 0.5 },
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      createdAt: Date.now(),
      ...over,
    } as never),
  )) as Id<'waterBodies'>;
}

async function seedReport(
  t: T,
  authorId: Id<'profiles'>,
  waterBodyId: Id<'waterBodies'>,
  minutesAgo: number,
  extra: Partial<Doc<'reports'>> = {},
): Promise<Id<'reports'>> {
  const at = Date.now() - minutesAgo * MIN;
  return await t.run((ctx) =>
    ctx.db.insert('reports', {
      authorId,
      waterBodyId,
      point: { lat: 0.5, lng: 0.5 },
      skateEndTime: at,
      reportTime: at,
      source: 'native' as const,
      iceTypes: [],
      surfaceTags: [],
      photoIds: [],
      moderationStatus: 'visible' as const,
      hazardIdsCreated: [],
      createdAt: at,
      updatedAt: at,
      ...extra,
    }),
  );
}

/**
 * `n` lakes at a digest's worst: each full ({@link DIGEST_SCAN_PER_LAKE} visible reports), every
 * report by its own seed person (an author read each, listing nothing), distinct everywhere so the
 * loader's memo saves nothing. Returns the digest's `bodies`.
 */
async function seedWorstLakes(t: T, n: number, tag: string) {
  const lakeId = await seedLake(t, `Template ${tag}`);
  const author = await seedUser(t, `${SEED_CLERK_PREFIX}template-${tag}`);
  const reportId0 = await seedReport(t, author, lakeId, 5);
  const [lake0, author0, report0] = await t.run(async (ctx) => [
    await ctx.db.get(lakeId),
    await ctx.db.get(author),
    await ctx.db.get(reportId0),
  ]);
  if (!lake0 || !author0 || !report0) throw new Error('expected templates');
  const strip = <D extends { _id: unknown; _creationTime: unknown }>({
    _id,
    _creationTime,
    ...rest
  }: D) => rest;
  return await t.run(async (ctx) => {
    const out = [];
    for (let l = 0; l < n; l++) {
      const lake = await ctx.db.insert('waterBodies', {
        ...strip(lake0),
        name: `Lake ${tag}-${l}`,
      });
      let reportId: Id<'reports'> | undefined;
      for (let r = 0; r < DIGEST_SCAN_PER_LAKE; r++) {
        const by = await ctx.db.insert('profiles', {
          ...strip(author0),
          clerkUserId: `${SEED_CLERK_PREFIX}${tag}-${l}-${r}`,
        });
        reportId = await ctx.db.insert('reports', {
          ...strip(report0),
          authorId: by,
          waterBodyId: lake,
        });
      }
      out.push({ waterBodyId: lake, reportId, count: DIGEST_SCAN_PER_LAKE });
    }
    return out;
  });
}

async function seedNotification(
  t: T,
  userId: Id<'profiles'>,
  type: Doc<'notifications'>['type'],
  payload: Record<string, unknown>,
): Promise<Id<'notifications'>> {
  return await t.run((ctx) =>
    ctx.db.insert('notifications', { userId, type, payload, createdAt: Date.now() }),
  );
}

async function seedBounty(
  t: T,
  requesterId: Id<'profiles'>,
  waterBodyId: Id<'waterBodies'>,
  createdAt: number,
): Promise<Id<'bounties'>> {
  return await t.run((ctx) =>
    ctx.db.insert('bounties', {
      requesterId,
      waterBodyId,
      windowHours: 48,
      status: 'open' as const,
      rewardPoints: 10,
      fulfillingReportIds: [],
      createdAt,
      expiresAt: createdAt + 48 * HOUR,
    }),
  );
}

async function detailsOf(
  t: T,
  ids: Id<'notifications'>[],
): Promise<Array<NotificationEmailDetail | null>> {
  const got = await t.query(internal.notificationDelivery.loadEmailDetails, {
    notificationIds: ids,
  });
  return got.map((g) => g.detail);
}

interface FetchCall {
  url: string;
  body: unknown;
}

/** A `fetch` stub: Expo and Resend answered by URL, Resend with the given status. */
function stubFetch(resendStatus = 200) {
  const calls: FetchCall[] = [];
  let n = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push({
        url,
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
      });
      if (!/api\.resend\.com/.test(url)) throw new Error(`unstubbed fetch: ${url}`);
      n++;
      return {
        ok: resendStatus < 300,
        status: resendStatus,
        statusText: resendStatus < 300 ? 'OK' : 'Refused',
        headers: new Headers(),
        json: async () => ({ id: `email-${n}` }),
      } as Response;
    }),
  );
  return calls;
}

interface ResendBody {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
  tags: Array<{ name: string; value: string }>;
}
const resendBodies = (calls: FetchCall[]) =>
  calls.filter((c) => /resend/.test(c.url)).map((c) => c.body as ResendBody);

beforeEach(() => {
  vi.stubEnv('RESEND_API_KEY', 're_test');
  vi.stubEnv('RESEND_FROM_EMAIL', 'Gli Updates <updates@example.test>');
  vi.stubEnv('WEB_APP_URL', 'https://app.example.test');
  vi.stubEnv('CONVEX_SITE_URL', 'https://example.convex.site');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the digest’s detail', () => {
  test('shows only what the feed would, names people as the card does, and holds its caps', async () => {
    const t = harness();
    const me = await seedUser(t, 'me', { email: 'me@example.test' });
    // Reports are public whatever the author's profile says (D13): a private author is still named.
    const alice = await seedUser(t, 'alice', {
      displayName: 'Alice Ames',
      profileVisibility: 'private',
    });
    const erin = await seedUser(t, 'erin', { displayName: 'Erin Eck' });
    const bob = await seedUser(t, 'bob');
    const carol = await seedUser(t, 'carol');
    const dave = await seedUser(t, 'dave');
    const seed = await seedUser(t, `${SEED_CLERK_PREFIX}zed`);
    const gone = await seedUser(t, 'gone', {
      displayName: 'Deleted skater',
      status: 'deleted',
    });
    const fan = await seedUser(t, 'fan');
    await t.run((ctx) =>
      ctx.db.insert('blocks', { blockerId: me, blockedId: carol, createdAt: 0 }),
    );
    // Someone who blocked the reader is left out too: a block hides both ways (D32).
    await t.run((ctx) => ctx.db.insert('blocks', { blockerId: dave, blockedId: me, createdAt: 0 }));

    const morey = await seedLake(t, 'Lake Morey');
    const removed = await seedLake(t, 'Taken Down Pond', { removedAt: Date.now() - HOUR });
    const fairlee = await seedLake(t, 'Lake Fairlee');

    const aliceReport = await seedReport(t, alice, morey, 30, {
      subAreaName: 'South end',
      skateQuality: 'good',
    });
    await seedReport(t, erin, morey, 10, { subAreaNames: ['North', 'East'] });
    await seedReport(t, gone, morey, 50);
    await seedReport(t, bob, morey, 5, { moderationStatus: 'hidden' });
    await seedReport(t, carol, morey, 6);
    await seedReport(t, dave, morey, 7);
    await seedReport(t, bob, morey, 8, { authorDeletedAt: Date.now() });
    await seedReport(t, me, morey, 9);
    await seedReport(t, seed, morey, 11);
    // From yesterday's digest: outside the window.
    await seedReport(t, alice, morey, 30 * 60);
    const removedReport = await seedReport(t, alice, removed, 20);
    let fairleeNewest: Id<'reports'> | null = null;
    for (let i = 0; i < 8; i++) {
      const id = await seedReport(t, fan, fairlee, 40 + i);
      fairleeNewest ??= id;
    }

    const digest = await seedNotification(t, me, 'nearby_report_digest', {
      bodies: [
        { waterBodyId: morey, reportId: aliceReport, count: 9 },
        { waterBodyId: removed, reportId: removedReport, count: 1 },
        { waterBodyId: fairlee, reportId: fairleeNewest, count: 8 },
      ],
      totalCount: 18,
      coalesceKey: `${me}:digest`,
    });
    const [detail] = await detailsOf(t, [digest]);
    expect(detail?.type).toBe('nearby_report_digest');
    if (detail?.type !== 'nearby_report_digest') return;
    expect(detail.lakes.map((l) => l.name)).toEqual(['Lake Morey', 'Lake Fairlee']);
    const [moreyLake, fairleeLake] = detail.lakes;
    expect(moreyLake?.reports.map((r) => [r.who, r.where, r.quality])).toEqual([
      ['Erin Eck', 'North & East', undefined],
      ['Alice Ames', 'South end', 'good'],
      ['Deleted skater', undefined, undefined],
    ]);
    expect(fairleeLake?.reports).toHaveLength(DIGEST_EMAIL_REPORTS_PER_LAKE);
    // Each lake carries its whole count, so the REPORTS column never reads the capped list.
    expect(detail.lakes.map((l) => l.count)).toEqual([3, 8]);
    // Counted as the email can show them: three on Morey (not the nine the digest counted), eight
    // on Fairlee; the taken-down lake not at all.
    expect(detail.reportCount).toBe(3 + 8);
    expect(detail.lakeCount).toBe(2);
  });

  test('lists the first lakes and counts the rest', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const pat = await seedUser(t, 'pat');
    const bodies = [];
    for (let i = 0; i < DIGEST_EMAIL_LAKES + 2; i++) {
      const lake = await seedLake(t, `Lake ${i}`);
      const reportId = await seedReport(t, pat, lake, 5);
      bodies.push({ waterBodyId: lake, reportId, count: 2 });
    }
    const digest = await seedNotification(t, me, 'nearby_report_digest', {
      bodies,
      totalCount: bodies.length * 2,
    });
    const [detail] = await detailsOf(t, [digest]);
    if (detail?.type !== 'nearby_report_digest') throw new Error('expected a digest');
    expect(detail.lakes).toHaveLength(DIGEST_EMAIL_LAKES);
    expect(detail.lakeCount).toBe(DIGEST_EMAIL_LAKES + 2);
    expect(detail.reportCount).toBe(DIGEST_EMAIL_LAKES * 1 + 2 * 2);
  });

  test('lakes emptied by moderation cost little, so a readable lake after many of them is still listed', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const pat = await seedUser(t, 'pat');
    const bodies = [];
    // More than the worst case's lake count, every report hidden since: each lists nothing.
    for (let i = 0; i < 2 * DIGEST_EMAIL_LAKES_READ; i++) {
      const lake = await seedLake(t, `Empty ${i}`);
      const reportId = await seedReport(t, pat, lake, 5, { moderationStatus: 'hidden' });
      bodies.push({ waterBodyId: lake, reportId, count: 1 });
    }
    const late = await seedLake(t, 'Late Lake');
    const lateReport = await seedReport(t, pat, late, 5);
    bodies.push({ waterBodyId: late, reportId: lateReport, count: 1 });
    const digest = await seedNotification(t, me, 'nearby_report_digest', {
      bodies,
      totalCount: bodies.length,
    });
    const [detail] = await detailsOf(t, [digest]);
    if (detail?.type !== 'nearby_report_digest') throw new Error('expected a digest');
    expect(detail.lakes.map((l) => l.name)).toEqual(['Late Lake']);
    expect(detail.lakeCount).toBe(1);
    expect(detail.reportCount).toBe(1);
  });

  test('a full chunk of digests at the worst case stays inside one query’s limits', async () => {
    // Every digest three times its share's worth of lakes. Without the read budget this passes
    // Convex's 4,096 index ranges.
    const t = harness();
    const me = await seedUser(t, 'me');
    const ids: Id<'notifications'>[] = [];
    for (let d = 0; d < EMAIL_DETAIL_CHUNK; d++) {
      const bodies = await seedWorstLakes(t, 3 * DIGEST_EMAIL_LAKES_READ, `${d}`);
      ids.push(await seedNotification(t, me, 'nearby_report_digest', { bodies }));
    }
    const details = await detailsOf(t, ids);
    expect(details).toHaveLength(EMAIL_DETAIL_CHUNK);
    // The read lakes list nothing and count nothing; the unread ones are counted as queued.
    for (const detail of details) {
      expect(detail).toMatchObject({
        lakes: [],
        lakeCount: 2 * DIGEST_EMAIL_LAKES_READ,
        reportCount: 2 * DIGEST_EMAIL_LAKES_READ * DIGEST_SCAN_PER_LAKE,
      });
    }
  });

  test('a digest read alone has the whole query’s budget, and still stays inside its limits', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const total = EMAIL_DETAIL_CHUNK * DIGEST_EMAIL_LAKES_READ + 6;
    const bodies = await seedWorstLakes(t, total, 'alone');
    const digest = await seedNotification(t, me, 'nearby_report_digest', { bodies });
    const [detail] = await detailsOf(t, [digest]);
    if (detail?.type !== 'nearby_report_digest') throw new Error('expected a digest');
    expect(detail.lakes).toEqual([]);
    // At least the whole chunk's ten shares of lakes were read; only the last few are counted unread.
    expect(detail.lakeCount).toBeGreaterThan(0);
    expect(detail.lakeCount).toBeLessThanOrEqual(
      total - EMAIL_DETAIL_CHUNK * DIGEST_EMAIL_LAKES_READ,
    );
  });

  test('finds the digest’s own newest report however far back its skate sorts', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const pat = await seedUser(t, 'pat');
    const lake = await seedLake(t, 'Lake Morey');
    // Twelve fresher skates outside the window fill the scan; the digest's report skated days ago.
    for (let i = 0; i < 12; i++) {
      await seedReport(t, pat, lake, 5 + i, { createdAt: Date.now() - 2 * 24 * HOUR });
    }
    const old = await seedReport(t, pat, lake, 3 * 24 * 60, { createdAt: Date.now() - HOUR });
    const digest = await seedNotification(t, me, 'nearby_report_digest', {
      bodies: [{ waterBodyId: lake, reportId: old, count: 1 }],
    });
    const [detail] = await detailsOf(t, [digest]);
    if (detail?.type !== 'nearby_report_digest') throw new Error('expected a digest');
    expect(detail.lakes[0]?.reports).toHaveLength(1);
    // A full scan can't see past itself: the digest's own count is the floor.
    expect(detail.reportCount).toBe(1);
  });

  test('finds a visible report posted in the window when the digest’s own is hidden, however far back both skates sort', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const pat = await seedUser(t, 'pat');
    const lake = await seedLake(t, 'Lake Morey');
    // Twelve fresher skates posted two days ago sort ahead of both of today's by skate time.
    for (let i = 0; i < 12; i++) {
      await seedReport(t, pat, lake, 2 * 24 * 60 + i, { createdAt: Date.now() - 2 * 24 * HOUR });
    }
    // Today's two posts describe skates three days back; the newer, the digest's own, was hidden.
    const seen = await seedReport(t, pat, lake, 3 * 24 * 60 + 5, {
      createdAt: Date.now() - 2 * HOUR,
    });
    const hidden = await seedReport(t, pat, lake, 3 * 24 * 60, {
      createdAt: Date.now() - HOUR,
      moderationStatus: 'hidden',
    });
    const digest = await seedNotification(t, me, 'nearby_report_digest', {
      bodies: [{ waterBodyId: lake, reportId: hidden, count: 2 }],
    });
    const [detail] = await detailsOf(t, [digest]);
    if (detail?.type !== 'nearby_report_digest') throw new Error('expected a digest');
    expect(detail.lakes).toHaveLength(1);
    expect(detail.lakes[0]?.reports.map((r) => r.at)).toEqual([
      (await t.run((ctx) => ctx.db.get(seen)))?.skateEndTime,
    ]);
    expect(detail.reportCount).toBe(1);
  });
});

describe('the other details', () => {
  test('a new bounty: its posted time and the reader’s own last report on that lake', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const asker = await seedUser(t, 'asker');
    const fairlee = await seedLake(t, 'Lake Fairlee');
    const morey = await seedLake(t, 'Lake Morey');
    const posted = Date.now() - 2 * HOUR;
    const bounty = await seedBounty(t, asker, fairlee, posted);
    await seedReport(t, me, morey, 60); // newer, another lake
    await seedReport(t, me, fairlee, 2 * 60, { moderationStatus: 'hidden' });
    const mine = await seedReport(t, me, fairlee, 3 * 24 * 60, { subAreaName: 'Treasure Island' });
    const row = await seedNotification(t, me, 'bounty_request', {
      bountyId: bounty,
      waterBodyId: fairlee,
    });
    const [detail] = await detailsOf(t, [row]);
    const report = await t.run((ctx) => ctx.db.get(mine));
    expect(detail).toEqual({
      type: 'bounty_request',
      postedAt: posted,
      lastLook: { at: report?.skateEndTime, where: 'Treasure Island' },
    });
    // Someone who never reported there gets no last look; a bounty gone keeps the row's time.
    const other = await seedUser(t, 'other');
    const ghost = await seedNotification(t, other, 'bounty_request', {
      bountyId: 'nope',
      waterBodyId: fairlee,
    });
    const [none] = await detailsOf(t, [ghost]);
    expect(none).toEqual({ type: 'bounty_request', postedAt: expect.any(Number) });
  });

  test('a bounty nearby: when the lake was last looked at by anyone, never the reader’s own look (D445)', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const asker = await seedUser(t, 'asker');
    const pat = await seedUser(t, 'pat');
    const fairlee = await seedLake(t, 'Lake Fairlee');
    const bounty = await seedBounty(t, asker, fairlee, Date.now() - 2 * HOUR);
    await seedReport(t, pat, fairlee, 60, { moderationStatus: 'hidden' });
    const newest = await seedReport(t, pat, fairlee, 3 * 60);
    await seedReport(t, me, fairlee, 5 * 60);
    const near = { band: 30, from: 'home' };
    const row = await seedNotification(t, me, 'bounty_request', {
      bountyId: bounty,
      waterBodyId: fairlee,
      near,
    });
    const report = await t.run((ctx) => ctx.db.get(newest));
    expect((await detailsOf(t, [row]))[0]).toEqual({
      type: 'bounty_request',
      postedAt: expect.any(Number),
      lastReport: report?.skateEndTime,
    });
    // A lake nobody has reported on, or an id that isn't one: no last report.
    const empty = await seedLake(t, 'Lake Morey');
    const quiet = await seedNotification(t, me, 'bounty_request', {
      bountyId: bounty,
      waterBodyId: empty,
      near,
    });
    const nowhere = await seedNotification(t, me, 'bounty_request', {
      bountyId: bounty,
      waterBodyId: 'gone',
      near,
    });
    for (const d of await detailsOf(t, [quiet, nowhere])) {
      expect(d).toEqual({ type: 'bounty_request', postedAt: expect.any(Number) });
    }
  });

  test('an answered bounty: the newest answer the reader may see, quoted as the card quotes it', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const joy = await seedUser(t, 'joy', { displayName: 'Joy Okafor' });
    const blockedOne = await seedUser(t, 'blocked');
    await t.run((ctx) =>
      ctx.db.insert('blocks', { blockerId: me, blockedId: blockedOne, createdAt: 0 }),
    );
    const lake = await seedLake(t, 'Lake Fairlee');
    const bounty = await seedBounty(t, me, lake, Date.now() - 5 * HOUR);
    const shown = await seedReport(t, joy, lake, 60, {
      subAreaName: 'Treasure Island',
      skateQuality: 'fair',
      notes: '  Two inches of snow\n on top.  ',
    });
    const hidden = await seedReport(t, joy, lake, 30, {
      moderationStatus: 'hidden',
      notes: 'A secret',
    });
    const fromBlocked = await seedReport(t, blockedOne, lake, 10, { notes: 'Muted' });
    const row = await seedNotification(t, me, 'bounty_answered', {
      bountyId: bounty,
      waterBodyId: lake,
      reportIds: [shown, hidden, fromBlocked, 'not-an-id', 7],
      count: 3,
    });
    const [detail] = await detailsOf(t, [row]);
    const report = await t.run((ctx) => ctx.db.get(shown));
    expect(detail).toEqual({
      type: 'bounty_answered',
      report: {
        who: 'Joy Okafor',
        where: 'Treasure Island',
        at: report?.skateEndTime,
        quality: 'fair',
        quote: 'Two inches of snow on top.',
      },
    });
    // Nothing the reader may see: no preview.
    const none = await seedNotification(t, me, 'bounty_answered', {
      bountyId: bounty,
      waterBodyId: lake,
      reportIds: [hidden],
    });
    expect((await detailsOf(t, [none]))[0]).toEqual({ type: 'bounty_answered' });
    // A lake taken down since: its answer is not previewed, however visible the report.
    await t.run((ctx) => ctx.db.patch(lake, { removedAt: Date.now() - HOUR }));
    expect((await detailsOf(t, [row]))[0]).toEqual({ type: 'bounty_answered' });
  });

  test('an unreported skate: the bay and lake, and the app it came from — only the reader’s own', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const someone = await seedUser(t, 'someone');
    const lake = await seedLake(t, 'Lake Champlain');
    const bay = await t.run((ctx) =>
      ctx.db.insert('waterBodySubAreas', {
        waterBodyId: lake,
        name: 'Malletts Bay',
        searchText: 'Malletts Bay',
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [0, 0],
              [0, 0.5],
              [0.5, 0.5],
              [0, 0],
            ],
          ],
        },
        centroid: { lat: 0.2, lng: 0.2 },
        bbox: { minLat: 0, minLng: 0, maxLat: 0.5, maxLng: 0.5 },
        surfaceAreaSqM: 1000,
        createdByUserId: someone,
        displayScore: 1,
        minVisibleZoom: 10,
        createdAt: 0,
        updatedAt: 0,
      } as never),
    );
    const activity = (who: Id<'profiles'>, provider: Doc<'gpsActivities'>['provider']) =>
      t.run((ctx) =>
        ctx.db.insert('gpsActivities', {
          userId: who,
          provider,
          providerActivityId: `${who}-${provider}`,
          sportType: 'IceSkate',
          startTime: Date.now() - HOUR,
          detectedAt: Date.now(),
          promptState: 'prompted' as const,
          waterBodyId: lake,
          subAreaId: bay as Id<'waterBodySubAreas'>,
        } as never),
      );
    const mine = await activity(me, 'strava');
    const theirs = await activity(someone, 'garmin');
    const native = await activity(me, 'native');
    const row = (activityId: string) =>
      seedNotification(t, me, 'activity_detected', {
        kind: 'activity',
        activityId,
        waterBodyId: lake,
        startTime: Date.now() - HOUR,
      });
    const offLake = await seedNotification(t, me, 'activity_detected', {
      kind: 'activity',
      activityId: mine,
      startTime: Date.now() - HOUR,
    });
    const details = await detailsOf(t, [
      await row(mine),
      await row(theirs),
      await row(native),
      offLake,
    ]);
    expect(details).toEqual([
      { type: 'activity_detected', where: 'Malletts Bay · Lake Champlain', source: 'Strava' },
      { type: 'activity_detected', where: 'Lake Champlain' },
      { type: 'activity_detected', where: 'Malletts Bay · Lake Champlain' },
      // A skate on no lake we know says no place.
      { type: 'activity_detected', source: 'Strava' },
    ]);
  });

  test('an unreported skate’s town and state: where its track starts, else its bay or lake', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const someone = await seedUser(t, 'someone');
    const town = (name: string, west: number) => ({
      externalId: `relation/${name}`,
      name,
      level: 'town' as const,
      state: 'NH',
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [west, 0],
            [west + 1, 0],
            [west + 1, 1],
            [west, 1],
            [west, 0],
          ],
        ],
      },
      bbox: { minLat: 0, minLng: west, maxLat: 1, maxLng: west + 1 },
      centroid: { lat: 0.5, lng: west + 0.5 },
    });
    await t.mutation(internal.adminAreas.importCanonical, {
      areas: [town('Enfield', 0), town('Lebanon', 1), town('Canaan', 2)],
    });
    // Its own point is in Enfield, its bay's in Lebanon; the inside point is read before the centroid.
    const lake = await seedLake(t, 'Mascoma Lake', {
      centroid: { lat: 0.5, lng: 2.5 },
      interiorPoint: { lat: 0.5, lng: 0.5 },
    });
    const old = await seedLake(t, 'Canaan Street Lake', { centroid: { lat: 0.5, lng: 2.5 } });
    const nowhere = await seedLake(t, 'Far Pond', { centroid: { lat: 40, lng: 40 } });
    const bay = await t.run((ctx) =>
      ctx.db.insert('waterBodySubAreas', {
        waterBodyId: lake,
        name: 'West Bay',
        searchText: 'West Bay',
        polygon: { type: 'Polygon', coordinates: [] },
        centroid: { lat: 0.5, lng: 1.5 },
        bbox: { minLat: 0, minLng: 1, maxLat: 1, maxLng: 2 },
        surfaceAreaSqM: 1000,
        createdByUserId: someone,
        displayScore: 1,
        minVisibleZoom: 10,
        createdAt: 0,
        updatedAt: 0,
      } as never),
    );
    let n = 0;
    const row = async (
      waterBodyId: Id<'waterBodies'>,
      over: Record<string, unknown> = {},
      who: Id<'profiles'> = me,
    ) => {
      n += 1;
      const activityId = await t.run((ctx) =>
        ctx.db.insert('gpsActivities', {
          userId: who,
          provider: 'garmin',
          providerActivityId: `skate-${n}`,
          sportType: 'IceSkate',
          startTime: Date.now() - HOUR,
          detectedAt: Date.now(),
          promptState: 'prompted' as const,
          waterBodyId,
          ...over,
        } as never),
      );
      return seedNotification(t, me, 'activity_detected', {
        kind: 'activity',
        activityId,
        waterBodyId,
        startTime: Date.now() - HOUR,
      });
    };
    const path = {
      type: 'LineString',
      coordinates: [
        [2.5, 0.5],
        [0.5, 0.5],
      ],
    };
    const details = await detailsOf(t, [
      await row(lake),
      await row(lake, { subAreaId: bay }),
      await row(lake, { subAreaId: bay, path }),
      await row(old),
      await row(nowhere),
      // Someone else's skate: the lake's own town, never where they set off.
      await row(lake, { subAreaId: bay, path }, someone),
    ]);
    expect(details.map((d) => (d?.type === 'activity_detected' ? d.where : d))).toEqual([
      'Mascoma Lake, Enfield, NH',
      'West Bay · Mascoma Lake, Lebanon, NH',
      'West Bay · Mascoma Lake, Canaan, NH',
      'Canaan Street Lake, Canaan, NH',
      'Far Pond',
      'Mascoma Lake, Enfield, NH',
    ]);
  });

  test('a watch skate’s invitation map: its file’s address while the skate is unposted, and only the owner’s', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const lake = await seedLake(t, 'Lake Champlain');
    const mapId = await t.run((ctx) => ctx.storage.store(new Blob(['png'], { type: 'image/png' })));
    const skate = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: me,
        provider: 'garmin',
        providerActivityId: 'g1',
        sportType: 'IceSkate',
        startTime: Date.now() - HOUR,
        detectedAt: Date.now(),
        promptState: 'prompted' as const,
        waterBodyId: lake,
        inviteMapStorageId: mapId,
      } as never),
    );
    const row = await seedNotification(t, me, 'activity_detected', {
      kind: 'activity',
      activityId: skate,
      waterBodyId: lake,
      startTime: Date.now() - HOUR,
      credit: 'Garmin',
    });
    const [detail] = await detailsOf(t, [row]);
    expect(detail).toMatchObject({ type: 'activity_detected', source: 'Garmin' });
    expect(detail?.type === 'activity_detected' && detail.mapUrl).toMatch(/^https?:\/\//);
    // Posted: the map isn't offered, whatever is left of it.
    const reportId = await seedReport(t, me, lake, 5);
    await t.run((ctx) =>
      ctx.db.patch(skate, { promptState: 'converted', linkedReportId: reportId }),
    );
    const [after] = await detailsOf(t, [row]);
    expect(after).not.toHaveProperty('mapUrl');
  });

  test('the odd shapes: a lake that is gone, a stray newest id, no bay, no ids, no lake', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const pat = await seedUser(t, 'pat');
    const lake = await seedLake(t, 'Lake Morey');
    const elsewhere = await seedLake(t, 'Elsewhere Pond');
    const stray = await seedReport(t, pat, elsewhere, 5);
    const digest = await seedNotification(t, me, 'nearby_report_digest', {
      bodies: [
        { waterBodyId: 'gone', reportId: stray, count: 4 },
        // The newest id names a report on another lake: it never joins this one.
        { waterBodyId: lake, reportId: stray, count: 1 },
      ],
    });
    await seedReport(t, me, lake, 60);
    const bounty = await seedBounty(t, pat, lake, Date.now() - HOUR);
    const asked = await seedNotification(t, me, 'bounty_request', {
      bountyId: bounty,
      waterBodyId: lake,
    });
    const nowhere = await seedNotification(t, me, 'bounty_request', {
      bountyId: bounty,
      waterBodyId: 'gone',
    });
    const answered = await seedNotification(t, me, 'bounty_answered', {
      bountyId: bounty,
      waterBodyId: lake,
    });
    const [d, a, n, b] = await detailsOf(t, [digest, asked, nowhere, answered]);
    expect(d).toEqual({ type: 'nearby_report_digest', lakes: [], reportCount: 0, lakeCount: 0 });
    expect(a).toEqual({
      type: 'bounty_request',
      postedAt: expect.any(Number),
      lastLook: { at: expect.any(Number) },
    });
    expect(n).toEqual({ type: 'bounty_request', postedAt: expect.any(Number) });
    expect(b).toEqual({ type: 'bounty_answered' });
  });

  test('a row gone, a recipient gone, or a payload nobody can read has no detail; a verdict is plain', async () => {
    const t = harness();
    const me = await seedUser(t, 'me');
    const leaving = await seedUser(t, 'leaving', { deletionRequestedAt: Date.now() });
    const flag = await seedNotification(t, me, 'content_flag_resolved', {
      resolution: 'actioned',
    });
    const garbled = await seedNotification(t, me, 'nearby_report_digest', { bodies: 'nope' });
    const theirs = await seedNotification(t, leaving, 'content_flag_resolved', {
      resolution: 'actioned',
    });
    const deleted = await seedNotification(t, me, 'content_flag_resolved', {
      resolution: 'actioned',
    });
    await t.run((ctx) => ctx.db.delete(deleted));
    expect(await detailsOf(t, [flag, garbled, theirs, deleted])).toEqual([
      { type: 'plain' },
      null,
      null,
      null,
    ]);
  });
});

describe('deliverBatch, by email', () => {
  test('each email gets its own REF, on its tags and in its send-log row, and is stamped once taken', async () => {
    const t = harness();
    const me = await seedUser(t, 'me', { email: 'me@example.test', timezone: 'America/Chicago' });
    const pat = await seedUser(t, 'pat', { displayName: 'Pat Lacasse' });
    const lake = await seedLake(t, 'Mascoma Lake');
    const report = await seedReport(t, pat, lake, 20, { skateQuality: 'great' });
    const digest = await seedNotification(t, me, 'nearby_report_digest', {
      bodies: [{ waterBodyId: lake, reportId: report, count: 1 }],
      totalCount: 1,
    });
    const decision = await seedNotification(t, me, 'moderator_decision', {
      kind: 'request_decided',
      about: 'admit',
      outcome: 'approved',
      waterBodyId: lake,
    });
    const calls = stubFetch();
    const result = await t.action(internal.notificationDelivery.deliverBatch, {
      notificationIds: [digest, decision],
    });
    expect(result).toMatchObject({ rows: 2, emailed: 2 });

    const mails = resendBodies(calls);
    expect(mails.map((m) => m.subject)).toEqual([
      '1 new report near you on Mascoma Lake',
      'Gli added Mascoma Lake to the map',
    ]);
    const [digestMail, decisionMail] = mails;
    expect(digestMail?.text).toContain('Pat Lacasse');
    expect(digestMail?.text).toContain('GREAT');
    expect(digestMail?.text).toContain(`https://app.example.test/water/${lake}`);
    expect(digestMail?.text).toContain('https://app.example.test/settings/notifications');
    expect(digestMail?.text).toContain('Daily digest of all reports nearby');
    expect(decisionMail?.text).toMatch(/doesn't say anything about the ice/);
    for (const mail of mails) {
      expect(mail.headers['List-Unsubscribe']).toMatch(/example\.convex\.site\/unsubscribe\?u=/);
      expect(mail.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    }
    // A tag can't carry a hyphen (Resend's rule), so the REF rides it as `_`.
    const refs = mails.map((m) =>
      m.tags.find((tag) => tag.name === 'ref')?.value.replace('_', '-'),
    );
    expect(mails.map((m) => m.tags.find((tag) => tag.name === 'kind')?.value)).toEqual([
      'nearby_report_digest',
      'moderator_decision',
    ]);
    expect(new Set(refs).size).toBe(2);
    // The REF printed on the email is the one on its tag.
    expect(digestMail?.text).toContain(`${refs[0]}`);

    const logged = await t.run((ctx) => ctx.db.query('sentEmails').collect());
    expect(
      logged.map((r) => ({ kind: r.kind, ref: r.refCode, to: r.profileId, outcome: r.outcome })),
    ).toEqual([
      { kind: 'nearby_report_digest', ref: refs[0], to: me, outcome: 'accepted' },
      { kind: 'moderator_decision', ref: refs[1], to: me, outcome: 'accepted' },
    ]);
    expect(logged.map((r) => r.resendId)).toEqual(['email-1', 'email-2']);
    const rows = await t.run((ctx) => ctx.db.query('notifications').collect());
    expect(rows.every((r) => r.emailedAt !== undefined)).toBe(true);

    // A second run sends and logs nothing more.
    await t.action(internal.notificationDelivery.deliverBatch, {
      notificationIds: [digest, decision],
    });
    expect(resendBodies(calls)).toHaveLength(2);
    expect(await t.run((ctx) => ctx.db.query('sentEmails').collect())).toHaveLength(2);
  });

  test('an email Resend turns down is logged with its REF but never stamped', async () => {
    const t = harness();
    const me = await seedUser(t, 'me', { email: 'me@example.test' });
    const flag = await seedNotification(t, me, 'content_flag_resolved', {
      resolution: 'dismissed',
    });
    stubFetch(422);
    const result = await t.action(internal.notificationDelivery.deliverBatch, {
      notificationIds: [flag],
    });
    expect(result).toMatchObject({ emailed: 0 });
    expect((await t.run((ctx) => ctx.db.get(flag)))?.emailedAt).toBeUndefined();
    const logged = await t.run((ctx) => ctx.db.query('sentEmails').collect());
    expect(logged).toMatchObject([
      { kind: 'content_flag_resolved', profileId: me, outcome: 'rejected' },
    ]);
    expect(logged[0]?.refCode).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/);
  });

  test('a digest that spent its share of a full chunk’s reads listing nothing is read again alone, and sends', async () => {
    const t = harness();
    const me = await seedUser(t, 'me', { email: 'me@example.test' });
    const pat = await seedUser(t, 'pat');
    // The first digest: a share's worth of costly lakes that list nothing, then one that can.
    const costly = await seedWorstLakes(t, DIGEST_EMAIL_LAKES_READ + 1, 'first');
    const late = await seedLake(t, 'Late Lake');
    const lateReport = await seedReport(t, pat, late, 5);
    const first = await seedNotification(t, me, 'nearby_report_digest', {
      bodies: [...costly, { waterBodyId: late, reportId: lateReport, count: 1 }],
    });
    // Nine more to fill the chunk, each with a lake of its own to list.
    const rest: Id<'notifications'>[] = [];
    for (let i = 0; i < EMAIL_DETAIL_CHUNK - 1; i++) {
      const lake = await seedLake(t, `Lake ${i}`);
      const reportId = await seedReport(t, pat, lake, 5);
      rest.push(
        await seedNotification(t, me, 'nearby_report_digest', {
          bodies: [{ waterBodyId: lake, reportId, count: 1 }],
        }),
      );
    }
    // Shared, the first lists nothing.
    const [shared] = await detailsOf(t, [first, ...rest]);
    expect(shared).toMatchObject({ lakes: [] });
    const calls = stubFetch();
    const result = await t.action(internal.notificationDelivery.deliverBatch, {
      notificationIds: [first, ...rest],
    });
    expect(result).toMatchObject({ emailed: EMAIL_DETAIL_CHUNK });
    expect(resendBodies(calls).filter((b) => b.text?.includes('LATE LAKE'))).toHaveLength(1);
  });

  test('a digest read alone that runs out before a lake it can list is read on from there, and sends', async () => {
    const t = harness();
    const me = await seedUser(t, 'me', { email: 'me@example.test' });
    const pat = await seedUser(t, 'pat');
    // More costly empty lakes than even a whole query's budget reads, then one that can be listed.
    const costly = await seedWorstLakes(
      t,
      EMAIL_DETAIL_CHUNK * DIGEST_EMAIL_LAKES_READ + 6,
      'deep',
    );
    const late = await seedLake(t, 'Late Lake');
    const lateReport = await seedReport(t, pat, late, 5);
    const digest = await seedNotification(t, me, 'nearby_report_digest', {
      bodies: [...costly, { waterBodyId: late, reportId: lateReport, count: 1 }],
    });
    // Alone, the first read stops short and says where.
    const [first] = await detailsOf(t, [digest]);
    expect(first).toMatchObject({ lakes: [], unreadFrom: expect.any(Number) });
    const calls = stubFetch();
    const result = await t.action(internal.notificationDelivery.deliverBatch, {
      notificationIds: [digest],
    });
    expect(result).toMatchObject({ emailed: 1 });
    const [mail] = resendBodies(calls);
    expect(mail?.text).toContain('LATE LAKE');
    // The lakes before it were read and listed nothing: the subject counts the one it shows.
    expect(mail?.subject).toContain('Late Lake');
  });

  test('a digest with nothing left to show sends nothing, logs nothing and stays unstamped', async () => {
    const t = harness();
    const me = await seedUser(t, 'me', { email: 'me@example.test' });
    const pat = await seedUser(t, 'pat');
    const lake = await seedLake(t, 'Lake Morey');
    const report = await seedReport(t, pat, lake, 20, { moderationStatus: 'hidden' });
    const digest = await seedNotification(t, me, 'nearby_report_digest', {
      bodies: [{ waterBodyId: lake, reportId: report, count: 1 }],
    });
    const calls = stubFetch();
    const result = await t.action(internal.notificationDelivery.deliverBatch, {
      notificationIds: [digest],
      run: { job: NOTIFICATIONS_FLUSH_JOB, tickAt: Date.now() },
    });
    expect(result).toMatchObject({ emailed: 0 });
    // Counted skipped, so the batch's counts still add up to the rows due an email, under a line
    // of its own (not the no-address warning).
    const [batchReport] = await t.run((ctx) => ctx.db.query('cronRunReports').collect());
    expect(batchReport?.counts).toMatchObject({ emailed: 0, emailFailed: 0, emailSkipped: 1 });
    expect(batchReport?.lines.map((l) => [l.kind, l.text])).toEqual([
      ['line', 'email nearby_report_digest nothing left to send 1'],
    ]);
    expect(resendBodies(calls)).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query('sentEmails').collect())).toHaveLength(0);
    expect((await t.run((ctx) => ctx.db.get(digest)))?.emailedAt).toBeUndefined();
  });

  test('a detail read that fails costs its rows’ emails, counted failed, never the batch', async () => {
    const t = harness();
    const me = await seedUser(t, 'me', { email: 'me@example.test' });
    const flag = await seedNotification(t, me, 'content_flag_resolved', {
      resolution: 'actioned',
    });
    const calls = stubFetch();
    const real = await import('./lib/notificationEmailDetail');
    const spy = vi.spyOn(real, 'resolveEmailDetail').mockRejectedValue(new Error('boom'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const result = await t.action(internal.notificationDelivery.deliverBatch, {
        notificationIds: [flag],
      });
      expect(result).toMatchObject({ rows: 1, emailed: 0 });
    } finally {
      spy.mockRestore();
      warn.mockRestore();
    }
    expect(resendBodies(calls)).toHaveLength(0);
    expect((await t.run((ctx) => ctx.db.get(flag)))?.emailedAt).toBeUndefined();
  });
});
