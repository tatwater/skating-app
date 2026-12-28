/**
 * **The invitation to report on a watch skate, and its evening reminder** (B09 §5.1–§5.3): the
 * five-minute sweep, the reminder's rules, the skate door's stamp, the bell row's payload and the
 * invitation's map. Deliveries come in through the dev-only GPX door, as in `deliveries.test.ts`.
 */

import { DELIVERY_INVITE, DELIVERY_KEEP } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { DEV_DEPLOYMENT } from './lib/deployment';
import * as recurringWork from './lib/recurringWork';
import schema from './schema';
import { INVITE_READ, PERSON_INVITE_BATCH, REMIND_BATCH } from './skateInvitations';

const modules = import.meta.glob('./**/*.*s');

const MIN = 60_000;
const HOUR = 60 * MIN;
const ZONE = 'America/New_York';
/** Thu, Jan 15 2026, 9:00 AM in New York: the skate's start. */
const T0 = Date.UTC(2026, 0, 15, 14, 0, 0);
/** The skate arrives two hours on, at 11:00 AM. */
const ARRIVED = T0 + 2 * HOUR;
/** 7 PM in New York that evening. */
const SEVEN_PM = Date.UTC(2026, 0, 16, 0, 0, 0);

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

type T = ReturnType<typeof convexTest>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(ARRIVED);
  vi.stubEnv('CONVEX_CLOUD_URL', `https://${DEV_DEPLOYMENT}.convex.cloud`);
  vi.stubEnv('DEPLOYMENT_TIER', 'dev');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function seedUser(t: T, subject: string, timezone: string | null = ZONE) {
  const id = await t.run((ctx) =>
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
      ...(timezone !== null ? { timezone } : {}),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

/** A square lake over lat/lng 0..1 through the real import, and this winter's season open. */
async function seedWorld(t: T) {
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: [
      {
        source: 'osm' as const,
        states: ['VT'],
        externalId: 'osm/seed-0',
        osmId: 'osm/seed-0',
        name: 'Shelburne Pond',
        type: 'lakePond' as const,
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
      },
    ],
  });
  await t.run((ctx) =>
    ctx.db.insert('imageryIngestSeasons', {
      season: 'winter-2025-26',
      opensOn: '2025-11-20',
      openedBy: ['sentinel'],
      winterFrom: null,
      sitesSampled: 3,
      detectedAt: Date.UTC(2025, 10, 20),
      imageryNudgeOn: '2025-12-01',
    }),
  );
}

async function world(timezone: string | null = ZONE) {
  const t = convexTest({ schema, modules, transactionLimits: true });
  await seedWorld(t);
  const user = await seedUser(t, 'skater', timezone);
  await t.mutation(internal.deliveries.connectForTest, { userId: user.id, provider: 'garmin' });
  return { t, user };
}

/** Points at `lat`, from `lng0` to `lng1`, a minute apart from `start`. */
function line(n: number, { lat = 0.5, lng0 = 0.2, lng1 = 0.8, start = T0 } = {}) {
  return Array.from({ length: n }, (_, i) => ({
    lat,
    lng: lng0 + ((lng1 - lng0) * i) / Math.max(1, n - 1),
    t: start + i * MIN,
  }));
}

function gpx(points: readonly { lat: number; lng: number; t: number }[]): string {
  const pts = points
    .map(
      (p) =>
        `<trkpt lat="${p.lat}" lon="${p.lng}"><time>${new Date(p.t).toISOString()}</time></trkpt>`,
    )
    .join('');
  return `<?xml version="1.0"?><gpx version="1.1" creator="test"><trk><trkseg>${pts}</trkseg></trk></gpx>`;
}

function deliver(
  t: T,
  userId: Id<'profiles'>,
  points = line(20),
  extra: { deviceModel?: string } = {},
) {
  return t.action(internal.deliveries.deliverFromGpx, {
    userId,
    provider: 'garmin',
    gpx: gpx(points),
    ...extra,
  });
}

const activities = (t: T) => t.run((ctx) => ctx.db.query('gpsActivities').collect());
async function onlySkate(t: T): Promise<Doc<'gpsActivities'>> {
  const [row] = await activities(t);
  if (!row) throw new Error('a skate');
  return row;
}
const sweep = (t: T) => t.mutation(internal.skateInvitations.sweepSkateInvitations, {});
const remind = (t: T) => t.mutation(internal.skateInvitations.sendSkateReminders, {});
/** The queue flushed now (its settle window fast-forwarded), and the bell rows after it. */
async function bell(t: T) {
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query('notificationQueue').collect()) {
      await ctx.db.patch(row._id, { flushAfter: Date.now() - 1 });
    }
  });
  await t.mutation(internal.notifications.flushNotificationQueue, {});
  return t.run((ctx) => ctx.db.query('notifications').collect());
}
const at = (ms: number) => vi.setSystemTime(ms);

describe('the invitation', () => {
  test('goes about a quarter hour after the skate arrives, once, with its device and its end', async () => {
    const { t, user } = await world();
    await deliver(t, user.id, line(20), { deviceModel: 'fēnix 8' });
    at(ARRIVED + DELIVERY_INVITE.settleMs - MIN);
    expect((await sweep(t)).prompted).toBe(0);
    at(ARRIVED + DELIVERY_INVITE.settleMs + MIN);
    const out = await sweep(t);
    expect(out).toMatchObject({ scanned: 1, prompted: 1, failed: 0 });
    expect(out.cronReport.worked).toBe(true);
    const row = await onlySkate(t);
    expect(row.promptState).toBe('prompted');
    // Invited at 11:15 AM in the lake's zone: the reminder is set for 7 PM that evening.
    expect(row.reminderDueAt).toBe(SEVEN_PM);
    const [n] = await bell(t);
    expect(n?.type).toBe('activity_detected');
    expect(n?.payload).toMatchObject({
      activityId: row._id,
      credit: 'Garmin fēnix 8',
      endTime: T0 + 19 * MIN,
    });
    expect(n?.payload.nearOnly).toBeUndefined();
    expect(n?.payload.reminder).toBeUndefined();
    // Never twice.
    expect((await sweep(t)).scanned).toBe(0);
    const days = await t.run((ctx) => ctx.db.query('notificationDays').collect());
    expect(days.find((d) => d.writer === 'invite')?.counts).toMatchObject({ prompted: 1 });
  });

  test('a skate kept near only says so, and gets no end time it never had a track for', async () => {
    const { t, user } = await world();
    expect(await deliver(t, user.id, line(20, { lng0: 1.0004, lng1: 1.0008 }))).toBe(
      'keptNearOnly',
    );
    at(ARRIVED + DELIVERY_INVITE.settleMs + MIN);
    await sweep(t);
    const [n] = await bell(t);
    expect(n?.payload).toMatchObject({ credit: 'Garmin', nearOnly: true });
  });

  test('a skate whose sheet was opened before the queue flushed is never announced', async () => {
    const { t, user } = await world();
    await deliver(t, user.id);
    at(ARRIVED + DELIVERY_INVITE.settleMs + MIN);
    await sweep(t);
    const row = await onlySkate(t);
    await user.as.mutation(api.skateInvitations.markSkateSheetOpened, { activityId: row._id });
    expect(await bell(t)).toEqual([]);
  });

  test('an invitation that goes after 5 PM gets no reminder; nor one with no zone to read', async () => {
    const late = await world();
    // Arrives at 5:00 PM in New York, invited at 5:15.
    at(Date.UTC(2026, 0, 15, 22, 0));
    await deliver(late.t, late.user.id, line(20, { start: Date.UTC(2026, 0, 15, 20, 0) }));
    at(Date.UTC(2026, 0, 15, 22, 0) + DELIVERY_INVITE.settleMs + MIN);
    expect((await sweep(late.t)).prompted).toBe(1);
    expect((await onlySkate(late.t)).reminderDueAt).toBeUndefined();

    at(ARRIVED);
    const zoneless = await world(null);
    await deliver(zoneless.t, zoneless.user.id);
    at(ARRIVED + DELIVERY_INVITE.settleMs + MIN);
    expect((await sweep(zoneless.t)).prompted).toBe(1);
    expect((await onlySkate(zoneless.t)).reminderDueAt).toBeUndefined();
  });

  test('invites a few of one person’s skates a sweep, and the rest on the next', async () => {
    const { t, user } = await world();
    for (let i = 0; i < PERSON_INVITE_BATCH + 2; i++) {
      await deliver(t, user.id, line(20, { start: T0 - (i + 1) * 3 * HOUR }));
    }
    at(ARRIVED + DELIVERY_INVITE.settleMs + MIN);
    expect(await sweep(t)).toMatchObject({
      scanned: PERSON_INVITE_BATCH + 2,
      prompted: PERSON_INVITE_BATCH,
    });
    expect(await sweep(t)).toMatchObject({ scanned: 2, prompted: 2 });
  });

  test('a parked invitation is the daily retry’s, and never blocks the range behind it', async () => {
    const { t, user } = await world();
    for (let i = 0; i < INVITE_READ + 1; i++) {
      await deliver(t, user.id, line(20, { start: T0 - (i + 1) * 3 * HOUR }));
    }
    await t.run(async (ctx) => {
      const rows = await ctx.db.query('gpsActivities').collect();
      for (const row of rows.slice(0, INVITE_READ)) {
        await ctx.db.patch(row._id, { promptParkedAt: Date.now(), promptAttempts: 3 });
      }
    });
    at(ARRIVED + DELIVERY_INVITE.settleMs + MIN);
    expect(await sweep(t)).toMatchObject({ scanned: 1, prompted: 1 });
  });

  test('a tick whose invitations fail is a failed run, with its counts, never a healthy one', async () => {
    const { t, user } = await world();
    await deliver(t, user.id);
    at(ARRIVED + DELIVERY_INVITE.settleMs + MIN);
    const real = recurringWork.asItem;
    vi.spyOn(recurringWork, 'asItem').mockImplementation(async (key, work) => {
      if (key === user.id) throw new Error('no luck');
      return real(key, work);
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const out = await t.mutation(internal.skateInvitations.sweepSkateInvitations, {
      tickAt: Date.now(),
    });
    expect(out).toMatchObject({ prompted: 0, failed: 1 });
    // Nothing changed, yet the tick is a run: a failed report always is.
    expect(out.cronReport).toMatchObject({ outcome: 'failed', counts: { failed: 1 } });
    expect(out.cronReport.detail).toBe("1 person's invitations failed");
    // The failure is the run's to show; the day counter's keys are the page's tiles, which have none.
    const days = await t.run((ctx) => ctx.db.query('notificationDays').collect());
    expect(days.some((d) => d.writer === 'invite')).toBe(false);
  });

  test('the hourly prompt sweep no longer hands out the expiry; this one does, counted on its run', async () => {
    const { t, user } = await world();
    await deliver(t, user.id);
    at(ARRIVED + DELIVERY_KEEP.keepMs + HOUR);
    const tickAt = Date.now();
    await t.mutation(internal.skateInvitations.sweepSkateInvitations, { tickAt });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await activities(t)).toEqual([]);
    const runs = await t.run((ctx) => ctx.db.query('cronRuns').collect());
    expect(runs.find((r) => r.job === 'invite watch skates')?.counts).toMatchObject({ expired: 1 });
    // Never on the day counter, whose `expired` is the queue's.
    const days = await t.run((ctx) => ctx.db.query('notificationDays').collect());
    expect(days.some((d) => 'expired' in d.counts)).toBe(false);
  });
});

describe('the evening reminder', () => {
  /** Delivered, invited at 11:15 AM, its first bell row written. */
  async function invited(model?: string) {
    const w = await world();
    await deliver(w.t, w.user.id, line(20), model !== undefined ? { deviceModel: model } : {});
    at(ARRIVED + DELIVERY_INVITE.settleMs + MIN);
    await sweep(w.t);
    await bell(w.t);
    return { ...w, skate: await onlySkate(w.t) };
  }

  test('waits for 7 PM, goes once, and takes the invitation’s place in the bell', async () => {
    const { t, skate } = await invited();
    at(SEVEN_PM - MIN);
    expect((await remind(t)).reminded).toBe(0);
    at(SEVEN_PM + 2 * MIN);
    expect((await remind(t)).reminded).toBe(1);
    const row = await onlySkate(t);
    expect(row.remindedAt).toBe(SEVEN_PM + 2 * MIN);
    expect(row.reminderDueAt).toBeUndefined();
    const rows = await bell(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.payload).toMatchObject({ activityId: skate._id, reminder: true });
    // Once, ever.
    at(SEVEN_PM + 10 * MIN);
    expect((await remind(t)).reminded).toBe(0);
    // A reminder is the run's count, not the day counter's (whose keys are the page's tiles).
    const days = await t.run((ctx) => ctx.db.query('notificationDays').collect());
    expect(days.some((d) => d.writer === 'invite' && d.day === SEVEN_PM)).toBe(false);
  });

  test('the sweep hands the reminders out in their own transaction, counted on its run', async () => {
    const { t } = await invited();
    at(SEVEN_PM + MIN);
    const tickAt = Date.now();
    await t.mutation(internal.skateInvitations.sweepSkateInvitations, { tickAt });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    // The test clock moves a little with each transaction.
    expect((await onlySkate(t)).remindedAt).toBeGreaterThanOrEqual(SEVEN_PM + MIN);
    const runs = await t.run((ctx) => ctx.db.query('cronRuns').collect());
    expect(runs.find((r) => r.job === 'invite watch skates')?.counts).toMatchObject({
      reminded: 1,
    });
  });

  test('a full pass chains the next, so an evening’s reminders all go on its tick', async () => {
    const w = await world();
    for (let i = 0; i < REMIND_BATCH + 2; i++) {
      await deliver(w.t, w.user.id, line(20, { start: T0 - (i + 1) * 3 * HOUR }));
    }
    at(ARRIVED + DELIVERY_INVITE.settleMs + MIN);
    for (let i = 0; i < 6; i++) await sweep(w.t);
    expect((await activities(w.t)).filter((r) => r.reminderDueAt !== undefined)).toHaveLength(
      REMIND_BATCH + 2,
    );
    at(SEVEN_PM + MIN);
    expect(await remind(w.t)).toMatchObject({ reminded: REMIND_BATCH, more: true });
    await w.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await activities(w.t)).every((r) => r.remindedAt !== undefined)).toBe(true);
  });

  test('a reminder the queue holds past its last moment is dropped, and the invitation’s row stays', async () => {
    const { t, skate } = await invited();
    at(SEVEN_PM + 2 * MIN);
    expect((await remind(t)).reminded).toBe(1);
    // The flush stalls past the reminder's two hours: it goes nowhere, and the bell keeps the
    // invitation rather than nothing.
    at(SEVEN_PM + DELIVERY_INVITE.reminderLateMs + MIN);
    const rows = await bell(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.payload).toMatchObject({ activityId: skate._id });
    expect(rows[0]?.payload).not.toHaveProperty('reminder');
  });

  test('a reminder the flush drops leaves the invitation’s bell row where it was', async () => {
    const { t, skate, user } = await invited();
    at(SEVEN_PM + 2 * MIN);
    expect((await remind(t)).reminded).toBe(1);
    // The sheet opened from the skate between the queue and the flush.
    await user.as.mutation(api.skateInvitations.markSkateSheetOpened, { activityId: skate._id });
    const rows = await bell(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.payload).toMatchObject({ activityId: skate._id });
    expect(rows[0]?.payload).not.toHaveProperty('reminder');
  });

  test('a sweep that can’t send it within two hours of the hour lets it go', async () => {
    const { t } = await invited();
    at(SEVEN_PM + DELIVERY_INVITE.reminderLateMs + MIN);
    expect((await remind(t)).reminded).toBe(0);
    expect((await onlySkate(t)).remindedAt).toBeUndefined();
  });

  test('never after a dismissal, an opened sheet, a post, or the skate going', async () => {
    const dismissed = await invited();
    await dismissed.user.as.mutation(api.gpsActivities.setPromptState, {
      activityId: dismissed.skate._id,
      promptState: 'dismissed',
    });
    const opened = await invited();
    await opened.user.as.mutation(api.skateInvitations.markSkateSheetOpened, {
      activityId: opened.skate._id,
    });
    expect((await onlySkate(opened.t)).reminderDueAt).toBeUndefined();
    const posted = await invited();
    // Posting converts the skate (and links it): the reminder reads the state first.
    await posted.t.run((ctx) => ctx.db.patch(posted.skate._id, { promptState: 'converted' }));
    const gone = await invited();
    await gone.t.run((ctx) => ctx.db.delete(gone.skate._id));
    for (const w of [dismissed, opened, posted, gone]) {
      at(SEVEN_PM + MIN);
      expect((await remind(w.t)).reminded).toBe(0);
      vi.setSystemTime(ARRIVED);
    }
    // The dismissed skate's due time was cleared as it was asked about, so it isn't read again.
    expect((await onlySkate(dismissed.t)).reminderDueAt).toBeUndefined();
  });

  /** The same skate from its owner's own file, a minute in, on a report when `posted`. */
  async function fileOf(w: Awaited<ReturnType<typeof invited>>, posted: boolean) {
    const file = await w.user.as.mutation(api.gpsActivities.ingestTrack, {
      idempotencyKey: 'gpx:own:1',
      provider: 'gpx',
      path: { type: 'LineString', coordinates: line(20).map((p) => [p.lng, p.lat]) },
      startTime: T0 + MIN,
      endTime: T0 + 19 * MIN,
    });
    if (!posted) return undefined;
    return w.user.as.mutation(api.reports.create, {
      waterBodyId: w.skate.waterBodyId as Id<'waterBodies'>,
      activityId: file,
      skateEndTime: T0 + 19 * MIN,
      iceTypes: ['black_ice'],
      surfaceTags: ['smooth'],
      skateQuality: 'good',
    });
  }

  test('never for a skate posted from another copy of it; still for one whose file is on no report', async () => {
    const posted = await invited();
    await fileOf(posted, true);
    at(SEVEN_PM + MIN);
    expect(await remind(posted.t)).toMatchObject({ reminded: 0, failed: 0 });
    const row = (await activities(posted.t)).find((r) => r._id === posted.skate._id);
    expect(row?.remindedAt).toBeUndefined();
    expect(row?.reminderDueAt).toBeUndefined();

    vi.setSystemTime(ARRIVED);
    const waiting = await invited();
    await fileOf(waiting, false);
    at(SEVEN_PM + MIN);
    expect(await remind(waiting.t)).toMatchObject({ reminded: 1, failed: 0 });

    // One they posted and took back is theirs to post again, and nobody asks them to.
    vi.setSystemTime(ARRIVED);
    const back = await invited();
    const reportId = await fileOf(back, true);
    await back.user.as.mutation(api.reports.remove, { reportId: reportId as Id<'reports'> });
    at(SEVEN_PM + MIN);
    expect(await remind(back.t)).toMatchObject({ reminded: 0, failed: 0 });
  });

  test('a skate arriving after its report was posted from a file is never invited', async () => {
    const w = await world();
    const file = await w.user.as.mutation(api.gpsActivities.ingestTrack, {
      idempotencyKey: 'gpx:own:1',
      provider: 'gpx',
      path: { type: 'LineString', coordinates: line(20).map((p) => [p.lng, p.lat]) },
      startTime: T0 + MIN,
      endTime: T0 + 19 * MIN,
    });
    const body = (await onlySkate(w.t)).waterBodyId as Id<'waterBodies'>;
    const reportId = await w.user.as.mutation(api.reports.create, {
      waterBodyId: body,
      activityId: file,
      skateEndTime: T0 + 19 * MIN,
      iceTypes: ['black_ice'],
      surfaceTags: ['smooth'],
      skateQuality: 'good',
    });
    await deliver(w.t, w.user.id, line(20));
    at(ARRIVED + DELIVERY_INVITE.settleMs + MIN);
    await sweep(w.t);
    expect(await bell(w.t)).toEqual([]);
    expect((await activities(w.t)).map((r) => [r._id, r.linkedReportId])).toEqual([
      [file, reportId],
    ]);
  });

  test('five reminders beside full tracks of the same evening all go, inside the read limit', async () => {
    const w = await world();
    for (let i = 0; i < REMIND_BATCH; i++) {
      await deliver(w.t, w.user.id, line(20, { start: T0 - (i + 1) * 3 * HOUR }));
    }
    at(ARRIVED + DELIVERY_INVITE.settleMs + MIN);
    for (let i = 0; i < 4; i++) await sweep(w.t);
    // Each skate as long as one can be, with six copies as long that are on no report.
    const n = 8192;
    const coordinates = Array.from({ length: n }, (_, i) => [
      0.2 + (0.6 * i) / (n - 1) + Math.sin(i) * 1.234567e-5,
      0.5 + Math.cos(i) * 1.234567e-5,
      29.123456789012 + Math.sin(i / 7),
    ]);
    const path = { type: 'LineString' as const, coordinates };
    for (const row of await activities(w.t)) {
      const { _id, _creationTime, deviceModel, reminderDueAt, ...copy } = row;
      await w.t.run((ctx) => ctx.db.patch(_id, { path }));
      for (let k = 0; k < 6; k++) {
        await w.t.run((ctx) =>
          ctx.db.insert('gpsActivities', {
            ...copy,
            path,
            provider: 'gpx',
            providerActivityId: `gpx:${_id}-${k}`,
            startTime: copy.startTime + k,
            promptState: 'dismissed',
          }),
        );
      }
    }
    at(SEVEN_PM + MIN);
    let reminded = 0;
    for (let pass = 0; pass < REMIND_BATCH; pass++) {
      const out = await remind(w.t);
      expect(out.failed).toBe(0);
      reminded += out.reminded;
    }
    expect(reminded).toBe(REMIND_BATCH);
  });

  test('never to a person restricted from posting since the invitation', async () => {
    const { t, user } = await invited();
    await t.run((ctx) => ctx.db.patch(user.id, { canPostReports: false }));
    at(SEVEN_PM + MIN);
    expect((await remind(t)).reminded).toBe(0);
    const row = await onlySkate(t);
    expect(row.remindedAt).toBeUndefined();
    expect(row.reminderDueAt).toBeUndefined();
  });

  test('a person who turned the type off is reminded never, and the skate counts as reminded', async () => {
    const { t, user } = await invited();
    await t.run((ctx) =>
      ctx.db.patch(user.id, { notificationPrefs: { ...NOTIF_PREFS, activityDetected: false } }),
    );
    at(SEVEN_PM + MIN);
    expect((await remind(t)).reminded).toBe(0);
    expect((await onlySkate(t)).remindedAt).toBe(SEVEN_PM + MIN);
  });
});

describe('the skate door’s stamp', () => {
  test('is the owner’s alone, safe twice, and leaves anyone else’s skate as it was', async () => {
    const { t, user } = await world();
    const other = await seedUser(t, 'other');
    await deliver(t, user.id);
    const skate = await onlySkate(t);
    await other.as.mutation(api.skateInvitations.markSkateSheetOpened, { activityId: skate._id });
    expect((await onlySkate(t)).sheetOpenedAt).toBeUndefined();
    await user.as.mutation(api.skateInvitations.markSkateSheetOpened, { activityId: skate._id });
    const first = (await onlySkate(t)).sheetOpenedAt;
    expect(first).toBeGreaterThanOrEqual(ARRIVED);
    at(ARRIVED + MIN);
    await user.as.mutation(api.skateInvitations.markSkateSheetOpened, { activityId: skate._id });
    expect((await onlySkate(t)).sheetOpenedAt).toBe(first);
    await expect(
      t.mutation(api.skateInvitations.markSkateSheetOpened, { activityId: skate._id }),
    ).rejects.toThrow();
  });

  test('a skate that isn’t a watch’s is left alone', async () => {
    const { t, user } = await world();
    const id = await t.run((ctx) =>
      ctx.db.insert('gpsActivities', {
        userId: user.id,
        provider: 'native',
        providerActivityId: 'n1',
        sportType: 'IceSkate',
        startTime: T0,
        detectedAt: ARRIVED,
        promptState: 'pending',
      } as never),
    );
    await user.as.mutation(api.skateInvitations.markSkateSheetOpened, { activityId: id });
    const row = await t.run((ctx) => ctx.db.get(id));
    expect(row?.sheetOpenedAt).toBeUndefined();
  });
});

describe('the invitation’s map', () => {
  test('is drawn when a skate is kept with its track, and goes with the skate', async () => {
    const { t, user } = await world();
    await deliver(t, user.id, line(20), { deviceModel: 'fēnix 8' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const skate = await onlySkate(t);
    const storageId = skate.inviteMapStorageId;
    if (storageId === undefined) throw new Error('a map');
    const type = await t.run(async (ctx) => (await ctx.storage.get(storageId))?.type ?? null);
    expect(type).toBe('image/png');
    // Drawn once: a second plan has nothing to draw.
    expect(
      await t.query(internal.skateInvitations.inviteMapPlan, { activityId: skate._id }),
    ).toBeNull();
    at(ARRIVED + DELIVERY_KEEP.keepMs + HOUR);
    await t.mutation(internal.deliveries.expireHeld, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.run(async (ctx) => (await ctx.storage.get(storageId)) === null)).toBe(true);
  });

  test('goes when its owner’s account is erased, with the held skate', async () => {
    const { t, user } = await world();
    await deliver(t, user.id, line(20), { deviceModel: 'fēnix 8' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const storageId = (await onlySkate(t)).inviteMapStorageId;
    if (storageId === undefined) throw new Error('a map');
    await t.mutation(internal.accountDeletion.finalizeNow, { userId: user.id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await activities(t)).toEqual([]);
    expect(await t.run(async (ctx) => (await ctx.storage.get(storageId)) === null)).toBe(true);
  });

  test('is left to a photo its owner made of it: the emailed address names the file', async () => {
    const { t, user } = await world();
    await deliver(t, user.id, line(20), { deviceModel: 'fēnix 8' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const skate = await onlySkate(t);
    const storageId = skate.inviteMapStorageId;
    if (storageId === undefined) throw new Error('a map');
    await t.run(async (ctx) =>
      ctx.db.insert('photos', {
        moderationStatus: 'visible' as const,
        storageId,
        thumbStorageId: await ctx.storage.store(new Blob(['thumb'])),
        uploaderId: user.id,
        takenAt: T0,
        coord: { lat: 44.5, lng: -73.2 },
        placeOnMap: true,
        createdAt: T0,
      }),
    );
    at(ARRIVED + DELIVERY_KEEP.keepMs + HOUR);
    await t.mutation(internal.deliveries.expireHeld, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.run(async (ctx) => (await ctx.storage.get(storageId)) !== null)).toBe(true);
  });

  test('a retried delete leaves a file a photo came to name between its tries', async () => {
    const { t, user } = await world();
    await deliver(t, user.id, line(20), { deviceModel: 'fēnix 8' });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const storageId = (await onlySkate(t)).inviteMapStorageId;
    if (storageId === undefined) throw new Error('a map');
    // The first delete was refused; before its retry, the owner made a photo of the emailed file.
    await t.run(async (ctx) =>
      ctx.db.insert('photos', {
        moderationStatus: 'visible' as const,
        storageId,
        thumbStorageId: await ctx.storage.store(new Blob(['thumb'])),
        uploaderId: user.id,
        takenAt: T0,
        coord: { lat: 44.5, lng: -73.2 },
        placeOnMap: true,
        createdAt: T0,
      }),
    );
    await t.mutation(internal.groupShares.deleteMapFiles, { storageIds: [storageId], attempt: 1 });
    expect(await t.run(async (ctx) => (await ctx.storage.get(storageId)) !== null)).toBe(true);
    // Let go from the retries, too: nothing is scheduled to try it again.
    const retries = await t.run((ctx) =>
      ctx.db.system
        .query('_scheduled_functions')
        .filter((q) => q.eq(q.field('name'), 'groupShares:deleteMapFiles'))
        .collect(),
    );
    expect(retries.filter((j) => j.state.kind === 'pending')).toEqual([]);
  });

  test('plans the owner’s track, its start and its device; nothing for a near-only skate', async () => {
    const { t, user } = await world();
    await deliver(t, user.id, line(20, { lng0: 1.0004, lng1: 1.0008 }));
    const near = await onlySkate(t);
    expect(
      await t.query(internal.skateInvitations.inviteMapPlan, { activityId: near._id }),
    ).toBeNull();
    await t.run((ctx) => ctx.db.delete(near._id));
    await deliver(t, user.id, line(20), { deviceModel: 'fēnix 8' });
    const kept = await onlySkate(t);
    await t.run((ctx) => ctx.db.patch(kept._id, { inviteMapStorageId: undefined }));
    const plan = await t.query(internal.skateInvitations.inviteMapPlan, { activityId: kept._id });
    expect(plan?.track).toHaveLength(20);
    expect(plan?.putIn).toEqual(plan?.track?.[0]);
    expect(plan?.credit).toEqual({ maker: 'garmin', model: 'fēnix 8' });
    expect(plan?.outline?.type).toBe('Polygon');
  });

  test('a map drawn for a skate posted or gone meanwhile is not kept', async () => {
    const { t, user } = await world();
    await deliver(t, user.id);
    const skate = await onlySkate(t);
    const storageId = await t.run(async (ctx) => {
      const id = await ctx.storage.store(new Blob(['x']));
      return id;
    });
    await t.run((ctx) => ctx.db.patch(skate._id, { inviteMapStorageId: undefined }));
    expect(
      await t.mutation(internal.skateInvitations.attachInviteMap, {
        activityId: skate._id,
        storageId,
      }),
    ).toBe(true);
    // Already has one.
    expect(
      await t.mutation(internal.skateInvitations.attachInviteMap, {
        activityId: skate._id,
        storageId,
      }),
    ).toBe(false);
    await t.run((ctx) => ctx.db.delete(skate._id));
    expect(
      await t.mutation(internal.skateInvitations.attachInviteMap, {
        activityId: skate._id,
        storageId,
      }),
    ).toBe(false);
  });
});
