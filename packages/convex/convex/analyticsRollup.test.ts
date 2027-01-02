/**
 * The analytics rollups (Phase 07-2). The properties worth pinning are the ones that make the whole
 * pipeline trustworthy rather than merely present:
 *
 *  - **idempotence** — the 6-hourly job recomputes today and yesterday every run, and the backfill
 *    replays past days through the same code, so a re-run must land on the same number rather than
 *    doubling it.
 *  - **day attribution** — a report belongs to the day its *skate* ended, not the day it synced, or
 *    an offline flush would silently move activity between days.
 *  - **no invented data** — a bounty fulfilled before `fulfilledAt` shipped is absent from the
 *    time-to-fulfillment histogram, not guessed at.
 *  - **honest windows** — a photo uploaded minutes ago is mid-submission, not an orphan.
 */
import {
  HOUR_BUCKETS,
  INBOX_LANE_ORDER,
  metricDay,
  ROLLUP_DATED_LINKS,
  seasonOf,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { POINT_WORK_LINKS } from './analyticsRollup';
import { inMidwinter } from './clock.testing';
import { syncInboxSource, ticketSource } from './lib/inboxItems';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

// Seeded from the clock, then counted by the day.
beforeEach(inMidwinter);

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function harness() {
  const t = convexTest(schema, modules);
  return t;
}

const NOTIF_PREFS = {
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
};

async function seedProfile(
  t: ReturnType<typeof harness>,
  subject: string,
  extra: Record<string, unknown> = {},
): Promise<Id<'profiles'>> {
  return t.run((ctx) =>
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
      ...extra,
    }),
  );
}

let seq = 0;
async function seedBody(
  t: ReturnType<typeof harness>,
  extra: Record<string, unknown> = {},
): Promise<Id<'waterBodies'>> {
  const i = seq++;
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: `Pond ${i}`,
      searchText: `Pond ${i}`,
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [i, 0],
            [i, 1],
            [i + 1, 1],
            [i + 1, 0],
            [i, 0],
          ],
        ],
      },
      bbox: { minLat: 0, minLng: i, maxLat: 1, maxLng: i + 1 },
      centroid: { lat: 0.5, lng: i + 0.5 },
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
      ...extra,
    }),
  );
}

/** A report inserted directly — the rollup reads rows, so the create pipeline isn't under test here. */
async function seedReport(
  t: ReturnType<typeof harness>,
  authorId: Id<'profiles'>,
  waterBodyId: Id<'waterBodies'>,
  skateEndTime: number,
  createdAt = skateEndTime,
  extra: Record<string, unknown> = {},
): Promise<Id<'reports'>> {
  return t.run((ctx) =>
    ctx.db.insert('reports', {
      authorId,
      waterBodyId,
      point: { lat: 0.5, lng: 0.5 },
      skateEndTime,
      reportTime: createdAt,
      source: 'native' as const,
      iceTypes: [],
      surfaceTags: [],
      photoIds: [],
      moderationStatus: 'visible' as const,
      hazardIdsCreated: [],
      createdAt,
      updatedAt: createdAt,
      ...extra,
    }),
  );
}

const snapshot = (t: ReturnType<typeof harness>, metric: string, date: string) =>
  t.run((ctx) =>
    ctx.db
      .query('metricSnapshots')
      .withIndex('by_metric_date', (q) => q.eq('metric', metric).eq('date', date))
      .unique(),
  );

// `runRollup`/`backfill` now fan out to scheduled per-transaction jobs (each stays inside Convex's read
// budget). Rather than drive the scheduler (which needs fake timers, at odds with the `Date.now()` these
// seeds use), the metric tests invoke each job as its own mutation — exactly how prod runs them, one
// transaction apiece. The fan-out/chain *wiring* of `runRollup`/`backfill` is asserted separately below.
async function doRollup(t: ReturnType<typeof harness>): Promise<void> {
  const now = Date.now();
  await t.mutation(internal.analyticsRollup.rollupDayJob, { date: metricDay(now - DAY) });
  await t.mutation(internal.analyticsRollup.rollupDayJob, { date: metricDay(now) });
  await t.mutation(internal.analyticsRollup.rollupDistributionsJob, {});
  await t.mutation(internal.analyticsRollup.rollupActivityJob, {});
  await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
}
async function doBackfill(t: ReturnType<typeof harness>, days: number): Promise<void> {
  const now = Date.now();
  for (let i = days - 1; i >= 0; i--) {
    await t.mutation(internal.analyticsRollup.rollupDayJob, { date: metricDay(now - i * DAY) });
  }
  await t.mutation(internal.analyticsRollup.rollupDistributionsJob, {});
  await t.mutation(internal.analyticsRollup.rollupActivityJob, {});
  await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
}

/** Pending (not-yet-run) scheduled functions, by the function they'll invoke. */
async function pendingJobs(t: ReturnType<typeof harness>): Promise<string[]> {
  const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
  return scheduled.filter((f) => f.state.kind === 'pending').map((f) => f.name);
}

describe('runRollup — day attribution', () => {
  test('counts a report on the day its skate ended, not the day it synced', async () => {
    const t = harness();
    const author = await seedProfile(t, 'a');
    const body = await seedBody(t);
    const skate = Date.now() - 2 * DAY;
    // An offline report captured two days ago and flushed just now. Keyed on the skate, it belongs
    // to the day it describes — otherwise a reconnect would move a day's activity onto today.
    await seedReport(t, author, body, skate, Date.now());

    await doBackfill(t, 4);

    expect((await snapshot(t, 'reports_created', metricDay(skate)))?.scalar).toBe(1);
    expect((await snapshot(t, 'reports_created', metricDay(Date.now())))?.scalar).toBe(0);
  });

  test('excludes hidden reports from the activity count', async () => {
    const t = harness();
    const author = await seedProfile(t, 'a');
    const body = await seedBody(t);
    const skate = Date.now() - HOUR;
    await seedReport(t, author, body, skate);
    await seedReport(t, author, body, skate, skate, { moderationStatus: 'hidden' as const });

    await doRollup(t);
    expect((await snapshot(t, 'reports_created', metricDay(skate)))?.scalar).toBe(1);
  });
});

describe('runRollup — idempotence', () => {
  test('re-running the same day overwrites rather than doubling', async () => {
    const t = harness();
    const author = await seedProfile(t, 'a');
    const body = await seedBody(t);
    // A metric day is a **UTC** day, so "an hour ago" is not always today: run this suite between
    // 00:00 and 01:00 UTC and the report lands on yesterday's snapshot while the assertion reads
    // today's. `doRollup` covers both days, so the count was right and the question was wrong — it
    // failed for one hour out of every twenty-four, which is exactly long enough to look like a flake.
    // Each fixture is now asserted against the day it actually falls in.
    const skate = Date.now() - HOUR;
    await seedReport(t, author, body, skate);

    await doRollup(t);
    await doRollup(t);
    await doRollup(t);

    expect((await snapshot(t, 'reports_created', metricDay(skate)))?.scalar).toBe(1);
    // The profile is seeded with `createdAt: Date.now()`, so signups belong to today either way.
    // `.unique()` above would have thrown on a duplicate row for the (metric, date) pair.
    expect((await snapshot(t, 'signups', metricDay(Date.now())))?.scalar).toBe(1);
  });

  test('the backfill and the live job agree on a day they both cover', async () => {
    const t = harness();
    const author = await seedProfile(t, 'a');
    const body = await seedBody(t);
    // Same UTC-day care as the test above — read the day the fixture is in, not the day it is now.
    const skate = Date.now() - HOUR;
    await seedReport(t, author, body, skate);

    await doRollup(t);
    const live = (await snapshot(t, 'reports_created', metricDay(skate)))?.scalar;
    await doBackfill(t, 7);
    const replayed = (await snapshot(t, 'reports_created', metricDay(skate)))?.scalar;

    expect(replayed).toBe(live);
  });
});

describe('runRollup — bounty funnel', () => {
  const seedBounty = async (
    t: ReturnType<typeof harness>,
    requesterId: Id<'profiles'>,
    waterBodyId: Id<'waterBodies'>,
    extra: Record<string, unknown>,
  ) =>
    t.run((ctx) =>
      ctx.db.insert('bounties', {
        requesterId,
        waterBodyId,
        windowHours: 72,
        status: 'open' as const,
        rewardPoints: 10,
        fulfillingReportIds: [],
        createdAt: Date.now() - 3 * DAY,
        expiresAt: Date.now() + 27 * DAY,
        ...extra,
      }),
    );

  test('tallies the outcome mix and the time-to-fulfillment histogram', async () => {
    const t = harness();
    const user = await seedProfile(t, 'u');
    const body = await seedBody(t);
    const created = Date.now() - 3 * DAY;
    await seedBounty(t, user, body, { status: 'expired' as const });
    await seedBounty(t, user, body, {
      status: 'fulfilled' as const,
      createdAt: created,
      fulfilledAt: created + 8 * HOUR,
    });

    await doRollup(t);
    const today = metricDay(Date.now());

    expect((await snapshot(t, 'bounty_outcomes', today))?.meta).toEqual({
      expired: 1,
      fulfilled: 1,
    });
    // 8h lands in the [6, 12) bucket — index 1 of HOUR_BUCKETS.
    const buckets = (await snapshot(t, 'bounty_time_to_fulfillment_h', today))?.buckets;
    expect(buckets?.[1]).toBe(1);
    expect(buckets?.reduce((a, b) => a + b, 0)).toBe(1);
    expect(buckets).toHaveLength(HOUR_BUCKETS.length);
  });

  test('leaves a pre-instrumentation fulfillment out of the histogram instead of inventing a duration', async () => {
    const t = harness();
    const user = await seedProfile(t, 'u');
    const body = await seedBody(t);
    await seedBounty(t, user, body, { status: 'fulfilled' as const }); // no `fulfilledAt`

    await doRollup(t);
    const today = metricDay(Date.now());
    expect((await snapshot(t, 'bounty_outcomes', today))?.meta).toEqual({ fulfilled: 1 });
    expect((await snapshot(t, 'bounty_time_to_fulfillment_h', today))?.scalar).toBe(0);
  });
});

/**
 * Auto-merge is the one mechanism in the app that changes a safety row with no human in the loop, and
 * §14 says to watch the unmerge rate through the first winter. That makes this rollup the empirical
 * half of the merge bar: if it miscounts, the only evidence `AUTOMERGE_MIN_FOOTPRINT_IOU` is set right
 * is wrong too.
 */
describe('runRollup — hazard merges', () => {
  const seedAction = (
    t: ReturnType<typeof harness>,
    action: 'merge_hazards' | 'unmerge_hazards',
    extra: Record<string, unknown> = {},
  ) =>
    t.run((ctx) =>
      ctx.db.insert('moderationActions', {
        action,
        targetType: 'hazard' as const,
        targetId: 'h1',
        reason: 'Footprints overlap above the automatic-merge bar (D80).',
        createdAt: Date.now(),
        ...extra,
      }),
    );

  test('separates the machine’s merges from a moderator’s, and counts what was undone', async () => {
    const t = harness();
    const mod = await seedProfile(t, 'mod');
    await seedAction(t, 'merge_hazards'); // no actor ⇒ the machine did it
    await seedAction(t, 'merge_hazards');
    await seedAction(t, 'merge_hazards', { actorId: mod });
    await seedAction(t, 'unmerge_hazards', { actorId: mod });

    await doRollup(t);
    // A moderator merging two pins by hand is a healthy signal; an *automatic* merge they later undo
    // is the one that says the bar is too low, so the three can never be added up into one number.
    expect((await snapshot(t, 'hazard_merges', metricDay(Date.now())))?.meta).toEqual({
      'merged:automatic': 2,
      'merged:moderator': 1,
      unmerged: 1,
    });
  });

  test('writes a snapshot on a quiet day rather than leaving a hole in the series', async () => {
    const t = harness();
    await doRollup(t);
    // A missing point and a zero read very differently on a chart, and only one of them is true.
    expect((await snapshot(t, 'hazard_merges', metricDay(Date.now())))?.meta).toEqual({});
  });

  test('ignores moderation actions that are not merges', async () => {
    const t = harness();
    const mod = await seedProfile(t, 'mod');
    await t.run((ctx) =>
      ctx.db.insert('moderationActions', {
        actorId: mod,
        action: 'hide' as const,
        targetType: 'hazard' as const,
        targetId: 'h2',
        reason: 'Not a real hazard.',
        createdAt: Date.now(),
      }),
    );
    await doRollup(t);
    expect((await snapshot(t, 'hazard_merges', metricDay(Date.now())))?.meta).toEqual({});
  });

  test('re-running the day overwrites rather than doubling', async () => {
    const t = harness();
    await seedAction(t, 'merge_hazards');
    await doRollup(t);
    await doRollup(t);
    expect((await snapshot(t, 'hazard_merges', metricDay(Date.now())))?.meta).toEqual({
      'merged:automatic': 1,
    });
  });
});

describe('runRollup — photo orphans', () => {
  const seedPhoto = (
    t: ReturnType<typeof harness>,
    uploaderId: Id<'profiles'>,
    createdAt: number,
  ) =>
    t.run((ctx) =>
      ctx.db.insert('photos', {
        moderationStatus: 'visible' as const,
        storageId: `s${createdAt}`,
        thumbStorageId: `th${createdAt}`,
        uploaderId,
        placeOnMap: false,
        createdAt,
      }),
    );

  test('counts an unreferenced photo but not one still being submitted', async () => {
    const t = harness();
    const user = await seedProfile(t, 'u');
    const orphan = await seedPhoto(t, user, Date.now() - 5 * DAY);
    void orphan;
    await seedPhoto(t, user, Date.now() - 5 * 60 * 1000); // uploaded 5 minutes ago — mid-form

    await doRollup(t);
    expect((await snapshot(t, 'photo_orphans', metricDay(Date.now())))?.scalar).toBe(1);
  });

  test('does not count a photo a report references', async () => {
    const t = harness();
    const user = await seedProfile(t, 'u');
    const body = await seedBody(t);
    const photoId = await seedPhoto(t, user, Date.now() - 5 * DAY);
    await seedReport(t, user, body, Date.now() - 5 * DAY, Date.now() - 5 * DAY, {
      photoIds: [photoId],
    });

    await doRollup(t);
    expect((await snapshot(t, 'photo_orphans', metricDay(Date.now())))?.scalar).toBe(0);
  });
});

describe('runRollup — support queue depth', () => {
  // Pinned, because the metric is about which UTC day a ticket's open span touches.
  const NOW = Date.UTC(2026, 0, 15, 12, 0, 0);
  const TODAY = '2026-01-15';
  const YESTERDAY = '2026-01-14';
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const at = (day: number, hour: number) => Date.UTC(2026, 0, day, hour);
  /** The Inbox's backfill, done: until then the support metrics are saved with no number. */
  const markWhole = (t: ReturnType<typeof harness>) =>
    t.run((ctx) =>
      ctx.db.insert('inboxJobRuns', {
        job: 'backfill',
        phase: 'done',
        cursor: null,
        done: true,
        startedAt: at(1, 0),
        updatedAt: at(1, 0),
      }),
    );
  /** A deployment whose Inbox has filed everything. */
  const wholeInbox = async () => {
    const t = harness();
    await markWhole(t);
    return t;
  };
  /** A ticket, filed into the Inbox as every ticket is (the backfill's filing: open, or decided). */
  const seedTicket = (
    t: ReturnType<typeof harness>,
    category: 'bug' | 'account' | 'safety' | 'other',
    createdAt: number,
    resolvedAt?: number,
    extra: Record<string, unknown> = {},
  ) =>
    t.run(async (ctx) => {
      const id = await ctx.db.insert('supportTickets', {
        category,
        body: 'help',
        status: resolvedAt === undefined ? ('open' as const) : ('resolved' as const),
        createdAt,
        ...(resolvedAt === undefined ? {} : { resolvedAt }),
        ...extra,
      });
      await syncInboxSource(ctx, ticketSource(id), { history: true });
      return id;
    });

  test('counts each ticket on every day it was open at any point, by category', async () => {
    const t = await wholeInbox();
    await seedTicket(t, 'bug', at(10, 9), undefined, { status: 'in_progress' as const }); // open for days
    await seedTicket(t, 'account', at(14, 20), at(15, 2)); // filed late yesterday, resolved overnight
    await seedTicket(t, 'safety', at(14, 3), at(14, 5)); // came and went yesterday
    await seedTicket(t, 'other', at(15, 10)); // filed this morning
    await seedTicket(t, 'other', at(12, 9), at(13, 9)); // closed before yesterday began

    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});

    expect(await snapshot(t, 'support_queue_depth', TODAY)).toMatchObject({
      scalar: 3,
      meta: { bug: 1, account: 1, other: 1 },
    });
    expect(await snapshot(t, 'support_queue_depth', YESTERDAY)).toMatchObject({
      scalar: 3,
      meta: { bug: 1, account: 1, safety: 1 },
    });
  });

  test('the first tick of a day closes the day before with the hours after its last tick', async () => {
    const t = harness();
    // The last tick of the 14th ran at 18:00; a ticket filed at 21:00 and still open is the 14th's too.
    vi.setSystemTime(at(14, 18));
    await markWhole(t);
    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
    expect((await snapshot(t, 'support_queue_depth', YESTERDAY))?.scalar).toBe(0);

    await seedTicket(t, 'bug', at(14, 21));
    vi.setSystemTime(at(15, 0) + 60_000);
    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
    expect((await snapshot(t, 'support_queue_depth', YESTERDAY))?.scalar).toBe(1);
    expect((await snapshot(t, 'support_queue_depth', TODAY))?.scalar).toBe(1);
  });

  test('reads only what can count: no decided item without a decidedAt, none resolved long ago', async () => {
    const t = await wholeInbox();
    // A decided item lacking `decidedAt` sorts first on `by_lane_status_decided`; a bare range would
    // sweep it (and every old resolution) in. The lower bound is what keeps it out. No writer makes
    // one (a decided item always carries its instant); it is written raw to hold the bound.
    await t.run((ctx) =>
      ctx.db.insert('inboxItems', {
        key: 'ticket:none',
        kind: 'ticket',
        lane: 'support',
        laneOrder: INBOX_LANE_ORDER.support,
        facet: 'bug',
        status: 'decided',
        rankKey: at(1, 9),
        filedAt: at(1, 9),
        lastActivityAt: at(1, 9),
        memberCount: 1,
        refreshedAt: at(1, 9),
      }),
    );
    await seedTicket(t, 'account', at(1, 9), at(2, 9));

    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
    expect((await snapshot(t, 'support_queue_depth', TODAY))?.scalar).toBe(0);
    expect((await snapshot(t, 'support_queue_depth', YESTERDAY))?.scalar).toBe(0);
  });

  test('re-running overwrites, and the day backfill never rewrites a closed day', async () => {
    const t = harness();
    // The harness's clock never runs back, so the Inbox is marked whole at the test's first moment.
    vi.setSystemTime(at(13, 9));
    await markWhole(t);
    await seedTicket(t, 'bug', at(13, 9));
    vi.setSystemTime(at(14, 12));
    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
    vi.setSystemTime(at(15, 1));
    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
    // `.unique()` in `snapshot` throws on a duplicate row for the (metric, date) pair.
    expect((await snapshot(t, 'support_queue_depth', '2026-01-13'))?.scalar).toBe(1);

    // The ticket is erased with its submitter's account; a replay of the 13th must not forget it.
    await t.run(async (ctx) => {
      for (const ticket of await ctx.db.query('supportTickets').collect()) {
        await ctx.db.delete(ticket._id);
      }
    });
    vi.setSystemTime(NOW);
    for (const date of ['2026-01-13', YESTERDAY, TODAY]) {
      await t.mutation(internal.analyticsRollup.rollupDayJob, { date });
    }
    expect((await snapshot(t, 'support_queue_depth', '2026-01-13'))?.scalar).toBe(1);
  });

  /** Every support metric's row for a day, as stored. */
  const supportRows = (t: ReturnType<typeof harness>, date: string) =>
    Promise.all(
      (['support_volume', 'support_time_to_resolution_h', 'support_queue_depth'] as const).map(
        (m) => snapshot(t, m, date),
      ),
    );

  test('until the Inbox has filed everything, the support metrics save no number; the other links write as ever', async () => {
    const t = harness();
    await seedTicket(t, 'bug', at(14, 9), at(15, 2));
    await seedTicket(t, 'other', at(15, 10));
    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
    for (const date of [YESTERDAY, TODAY]) {
      await t.mutation(internal.analyticsRollup.rollupDayJob, { date });
    }
    for (const date of [YESTERDAY, TODAY]) {
      for (const row of await supportRows(t, date)) {
        // Saved, marked, with no count in it: not recorded, never zero and never short.
        expect(row?.meta).toEqual({ notReady: true });
        expect(row?.scalar).toBeUndefined();
        expect(row?.buckets).toBeUndefined();
      }
    }
    // The other links are untouched by it: the flag queue and the day's reports still count.
    expect((await snapshot(t, 'flag_queue_depth', TODAY))?.scalar).toBe(0);
    expect((await snapshot(t, 'reports_created', TODAY))?.scalar).toBe(0);

    // A source the backfill couldn't file still owed: not whole either.
    await markWhole(t);
    const failure = await t.run((ctx) =>
      ctx.db.insert('jobFailures', {
        job: 'inboxBackfill',
        key: 'k',
        attempts: 1,
        errorClass: 'Error',
        firstFailedAt: at(15, 1),
        lastFailedAt: at(15, 1),
      }),
    );
    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
    expect((await snapshot(t, 'support_queue_depth', TODAY))?.meta).toEqual({ notReady: true });

    // Whole: the next run counts both re-measured days, as it always has.
    await t.run((ctx) => ctx.db.delete(failure));
    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
    for (const date of [YESTERDAY, TODAY]) {
      await t.mutation(internal.analyticsRollup.rollupDayJob, { date });
    }
    expect(await snapshot(t, 'support_queue_depth', TODAY)).toMatchObject({
      scalar: 2,
      meta: { bug: 1, other: 1 },
    });
    expect(await snapshot(t, 'support_queue_depth', YESTERDAY)).toMatchObject({
      scalar: 1,
      meta: { bug: 1 },
    });
    expect(await snapshot(t, 'support_volume', TODAY)).toMatchObject({
      scalar: 1,
      meta: { other: 1 },
    });
    const resolved = (await snapshot(t, 'support_time_to_resolution_h', TODAY))?.buckets ?? [];
    expect(resolved.reduce((a, b) => a + b, 0)).toBe(1);
  });

  test('a day left unrecorded while it was re-measured stays unrecorded, never zero', async () => {
    const t = harness();
    // The 13th's last re-measure, as the first tick of the 14th: the Inbox not yet whole.
    vi.setSystemTime(at(14, 1));
    await seedTicket(t, 'bug', at(13, 9));
    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
    await t.mutation(internal.analyticsRollup.rollupDayJob, { date: '2026-01-13' });
    // The Inbox finishes; the 13th has aged out of the two re-measured days.
    await markWhole(t);
    vi.setSystemTime(NOW);
    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
    const row = await snapshot(t, 'support_queue_depth', '2026-01-13');
    expect(row?.meta).toEqual({ notReady: true });
    expect(row?.scalar).toBeUndefined();
    expect((await snapshot(t, 'support_queue_depth', YESTERDAY))?.scalar).toBe(1);
  });

  /** The Inbox's backfill restarted (`false`: under way, not ready again) or finished (`true`). */
  const backfillDone = (t: ReturnType<typeof harness>, done: boolean) =>
    t.run(async (ctx) => {
      const run = await ctx.db
        .query('inboxJobRuns')
        .withIndex('by_job', (q) => q.eq('job', 'backfill'))
        .first();
      if (run !== null) await ctx.db.patch(run._id, { done });
    });

  test('a not-ready run never destroys a number: a day measured while the Inbox was whole keeps it', async () => {
    const t = harness();
    vi.setSystemTime(at(13, 20));
    await markWhole(t);
    await seedTicket(t, 'bug', at(13, 9));
    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
    await t.mutation(internal.analyticsRollup.rollupDayJob, { date: '2026-01-13' });
    const measured = await supportRows(t, '2026-01-13');
    expect(measured[0]?.scalar).toBe(1);
    expect(measured[2]?.scalar).toBe(1);

    // The 14th's 23:00 tick finds a backfill restart under way. The 13th is still re-measured.
    vi.setSystemTime(at(14, 23));
    await backfillDone(t, false);
    await seedTicket(t, 'other', at(13, 22));
    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
    await t.mutation(internal.analyticsRollup.rollupDayJob, { date: '2026-01-13' });
    await t.mutation(internal.analyticsRollup.rollupDayJob, { date: YESTERDAY });
    // The 13th's numbers stand untouched, even short of the ticket filed after they were measured;
    // the 14th had none, so it is saved as not ready.
    expect(await supportRows(t, '2026-01-13')).toEqual(measured);
    for (const row of await supportRows(t, YESTERDAY)) {
      expect(row?.meta).toEqual({ notReady: true });
      expect(row?.scalar).toBeUndefined();
      expect(row?.buckets).toBeUndefined();
    }

    // Ready again: both re-measured days are measured as on any tick, the late ticket included.
    await backfillDone(t, true);
    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
    await t.mutation(internal.analyticsRollup.rollupDayJob, { date: '2026-01-13' });
    expect(await snapshot(t, 'support_queue_depth', '2026-01-13')).toMatchObject({
      scalar: 2,
      meta: { bug: 1, other: 1 },
    });
    expect((await snapshot(t, 'support_volume', '2026-01-13'))?.scalar).toBe(2);
    expect((await snapshot(t, 'support_queue_depth', YESTERDAY))?.scalar).toBe(2);
  });

  test('a not-ready run over a day with no number leaves it with none: an earlier not-ready, a capped read', async () => {
    const t = harness();
    await t.run(async (ctx) => {
      await ctx.db.insert('metricSnapshots', {
        metric: 'support_volume',
        date: TODAY,
        meta: { capped: true },
        updatedAt: at(15, 1),
      });
      await ctx.db.insert('metricSnapshots', {
        metric: 'support_queue_depth',
        date: TODAY,
        meta: { notReady: true },
        updatedAt: at(15, 1),
      });
    });
    await t.mutation(internal.analyticsRollup.rollupOperationalJob, {});
    await t.mutation(internal.analyticsRollup.rollupDayJob, { date: TODAY });
    for (const row of await supportRows(t, TODAY)) {
      expect(row?.meta).toEqual({ notReady: true });
      expect(row?.scalar).toBeUndefined();
      expect(row?.buckets).toBeUndefined();
    }
  });
});

describe('rollup orchestration (fan-out + chain wiring)', () => {
  test('runRollup schedules each part its own transaction, not one fat mutation', async () => {
    const t = harness();
    await t.mutation(internal.analyticsRollup.runRollup, {});
    const scheduled = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    const parts = scheduled
      .filter((f) => f.name.includes('rollupLinkWork'))
      .map((f) => {
        const a = f.args[0] as { link: string; date: string };
        return `${a.link} ${a.date}`;
      });
    // Each of a day's nine parts for yesterday and today, and the six right-now parts (D405): at
    // every cap the old day, activity and operational jobs each read past a transaction.
    const now = Date.now();
    const days = [metricDay(now - DAY), metricDay(now)];
    expect(parts.sort()).toEqual(
      [
        ...ROLLUP_DATED_LINKS.flatMap((l) => days.map((d) => `${l} ${d}`)),
        ...POINT_WORK_LINKS.map((l) => `${l} ${metricDay(now)}`),
      ].sort(),
    );
    const jobs = await pendingJobs(t);
    expect(jobs.some((n) => n.includes('rollupDayJob') || n.includes('rollupPulseDayJob'))).toBe(
      false,
    );
  });

  test('backfill self-chains one day per step, each of its parts its own transaction', async () => {
    const t = harness();
    await t.mutation(internal.analyticsRollup.backfill, { days: 5 });
    // Kicks a single `backfillStep` — each step starts one day's parts then schedules the next, so no
    // transaction ever holds more than one part of one day (the fix for a long backfill blowing the
    // budget, and since D405 for one day at its caps).
    const jobs = await pendingJobs(t);
    expect(jobs.filter((n) => n.includes('backfillStep'))).toHaveLength(1);
    expect(jobs.some((n) => n.includes('rollupDayJob'))).toBe(false);
    await t.mutation(internal.analyticsRollup.backfillStep, { offset: 1 });
    const after = await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
    const parts = after
      .filter((f) => f.name.includes('rollupLinkWork'))
      .map((f) => f.args[0] as { link: string; date: string });
    expect(parts.map((a) => a.link).sort()).toEqual([...ROLLUP_DATED_LINKS].sort());
    expect(new Set(parts.map((a) => a.date))).toEqual(new Set([metricDay(Date.now() - DAY)]));
  });

  test('backfill clamps the window to [1, 365] days', async () => {
    const t = harness();
    expect((await t.mutation(internal.analyticsRollup.backfill, { days: 10_000 })).days).toBe(365);
    expect((await t.mutation(internal.analyticsRollup.backfill, { days: 0 })).days).toBe(1);
  });
});

describe('sweepCorpus', () => {
  test('counts listed bodies per state and per zoom band, skipping delisted ones', async () => {
    const t = harness();
    await seedBody(t, { states: ['VT'], minVisibleZoom: 9 });
    await seedBody(t, { states: ['VT'], minVisibleZoom: 9 });
    await seedBody(t, { states: ['NY', 'VT'], minVisibleZoom: 7 }); // a border-spanning body counts in both
    await seedBody(t, { states: ['NH'], minVisibleZoom: 12, removedAt: Date.now() }); // removed
    await seedBody(t, { states: ['NH'], minVisibleZoom: 12, reviewStatus: 'rejected' }); // unlisted

    await t.mutation(internal.analyticsRollup.sweepCorpus, {});
    const today = metricDay(Date.now());

    const coverage = (await snapshot(t, 'state_coverage', today))?.meta as Record<string, number>;
    expect(coverage['VT:bodies']).toBe(3);
    expect(coverage['NY:bodies']).toBe(1);
    expect(coverage['NH:bodies']).toBeUndefined();

    const bands = (await snapshot(t, 'zoom_band_distribution', today))?.meta as Record<
      string,
      number
    >;
    expect(bands).toEqual({ z9: 2, z7: 1 });
  });

  test('buckets a body with no computed zoom as `always` rather than dropping it', async () => {
    const t = harness();
    await seedBody(t, { states: ['VT'] }); // pre-D49 row, no minVisibleZoom

    await t.mutation(internal.analyticsRollup.sweepCorpus, {});
    const bands = (await snapshot(t, 'zoom_band_distribution', metricDay(Date.now())))?.meta;
    expect(bands).toEqual({ always: 1 });
  });
});

describe('pruneGateEvents', () => {
  test('drops rows past the retention window and keeps the rest', async () => {
    const t = harness();
    const user = await seedProfile(t, 'u');
    const body = await seedBody(t);
    const insert = (createdAt: number) =>
      t.run((ctx) =>
        ctx.db.insert('bountyGateEvents', {
          waterBodyId: body,
          requesterId: user,
          decision: 'allowed' as const,
          weatherReopened: false,
          createdAt,
        }),
      );
    await insert(Date.now() - 200 * DAY);
    await insert(Date.now() - DAY);

    const result = await t.mutation(internal.analyticsRollup.pruneGateEvents, {});
    expect(result.deleted).toBe(1);
    const left = await t.run((ctx) => ctx.db.query('bountyGateEvents').collect());
    expect(left).toHaveLength(1);
  });
});

describe('pruneClientSignals', () => {
  test('drops rate-limit rows past their short window and keeps recent ones', async () => {
    const t = harness();
    const user = await seedProfile(t, 'u');
    const insert = (createdAt: number) =>
      t.run((ctx) =>
        ctx.db.insert('clientSignalEvents', {
          userId: user,
          signal: 'report_rejected_future_skate',
          createdAt,
        }),
      );
    await insert(Date.now() - 5 * DAY); // past the 2-day retention
    await insert(Date.now() - HOUR); // still fresh

    const result = await t.mutation(internal.analyticsRollup.pruneClientSignals, {});
    expect(result.deleted).toBe(1);
    const left = await t.run((ctx) => ctx.db.query('clientSignalEvents').collect());
    expect(left).toHaveLength(1);
  });
});

/**
 * The distribution behind the one constant a skater ever feels (A05c / D78).
 *
 * `RECURRENCE_PUBLIC_MIN_SEASONS` decides whether a pattern is shown or stays on the dashboard, and
 * "how many go public if I raise it" is only answerable as a histogram. If this miscounts, the bar
 * gets moved against a wrong picture.
 */
describe('runRollup — recurrence clusters', () => {
  const seedCluster = (
    t: ReturnType<typeof harness>,
    waterBodyId: Id<'waterBodies'>,
    hazardId: Id<'hazards'>,
    seasons: number[],
    extra: Record<string, unknown> = {},
  ) =>
    t.run((ctx) =>
      ctx.db.insert('hazardRecurrence', {
        waterBodyId,
        family: 'ridge' as const,
        geometryKind: 'point_radius' as const,
        geometry: { type: 'Point' as const, coordinates: [0.5, 0.5] },
        radiusMeters: 30,
        bbox: { minLat: 0.49, minLng: 0.49, maxLat: 0.51, maxLng: 0.51 },
        memberHazardIds: [hazardId],
        representativeHazardId: hazardId,
        seasonsObserved: seasons,
        windowSeasons: 4,
        firstReportedDayOfSeasonP25: 180,
        firstReportedDayOfSeasonP75: 200,
        distinctAuthorCount: 1,
        priority: 0.5,
        publiclyVisible: false,
        computedAt: Date.now(),
        computedForSeason: seasonOf(Date.now()),
        ...extra,
      }),
    );

  test('buckets patterns by how many winters each was seen in, with the denominator', async () => {
    const t = harness();
    const { waterBodyId, hazardId } = await seedBodyAndHazard(t);
    await seedCluster(t, waterBodyId, hazardId, [2026]);
    await seedCluster(t, waterBodyId, hazardId, [2026, 2027]);
    await seedCluster(t, waterBodyId, hazardId, [2026, 2027, 2028]);

    await doRollup(t);
    // Keyed with the denominator rather than a bare count: a bucket that lost its window would be the
    // same "3 winters" ambiguity the advisory copy exists to prevent, one surface over.
    expect(
      (await snapshot(t, 'recurrence_clusters_by_seasons', metricDay(Date.now())))?.meta,
    ).toEqual({ '1 of 4': 1, '2 of 4': 1, '3 of 4': 1 });
  });

  test('leaves out what can never go public', async () => {
    // A suppressed or promoted pattern is not a candidate for the bar, so counting it would inflate
    // the very number this chart exists to make honest.
    const t = harness();
    const mod = await seedProfile(t, 'mod');
    const { waterBodyId, hazardId } = await seedBodyAndHazard(t);
    await seedCluster(t, waterBodyId, hazardId, [2026, 2027]);
    await seedCluster(t, waterBodyId, hazardId, [2026, 2027], {
      suppressedAt: Date.now(),
      suppressedByUserId: mod,
      suppressReason: 'Not a pattern.',
    });

    await doRollup(t);
    expect(
      (await snapshot(t, 'recurrence_clusters_by_seasons', metricDay(Date.now())))?.meta,
    ).toEqual({ '2 of 4': 1 });
  });

  test('writes a zero rather than a hole when nothing has been computed', async () => {
    const t = harness();
    await doRollup(t);
    expect(
      (await snapshot(t, 'recurrence_clusters_by_seasons', metricDay(Date.now())))?.meta,
    ).toEqual({});
  });
});

/** A body and one hazard on it — the minimum a recurrence row needs to point at. */
async function seedBodyAndHazard(t: ReturnType<typeof harness>) {
  const author = await seedProfile(t, 'recurrence-author');
  const waterBodyId = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Shelburne Pond',
      searchText: 'Shelburne Pond',
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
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
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    }),
  );
  const hazardId = await t.run((ctx) =>
    ctx.db.insert('hazards', {
      waterBodyId,
      type: 'pressure_ridge' as const,
      geometryKind: 'point_radius' as const,
      geometry: { type: 'Point' as const, coordinates: [0.5, 0.5] },
      radiusMeters: 30,
      bbox: { minLat: 0.49, minLng: 0.49, maxLat: 0.51, maxLng: 0.51 },
      createdByUserId: author,
      photoIds: [],
      status: 'active' as const,
      moderationStatus: 'visible' as const,
      firstReportedAt: Date.now(),
      lastConfirmedAt: Date.now(),
      confirmCount: 0,
      goneCount: 0,
      createdAt: Date.now(),
    }),
  );
  return { waterBodyId, hazardId };
}
