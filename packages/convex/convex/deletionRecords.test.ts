/**
 * **An account deletion's chain, recorded** (B01-8g-1, D378; the founder's R3): one `deletionRecords`
 * row per deletion, opened at the lock, a stage patched as each page ends, sealed at the tombstone —
 * and, the hard constraint, **nothing in it identifies the person once it is sealed**. Also the
 * finalize cron's report (D376) and its prune of sealed records past their 30 days.
 */

import {
  DELETION_GRACE_MS,
  DELETION_RECORD_KEEP_MS,
  DELETION_STAGES,
  type DeletionStageRecord,
  deletedClerkUserId,
  deletedUsername,
  KNOW_BEFORE_YOU_GO,
  KNOW_BEFORE_YOU_GO_SHA256,
  RETENTION_COUNTS,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { STAGES } from './accountDeletion';
import { DELETION_RECORDS_PRUNED_PER_TICK, stagesWithPage } from './lib/deletionRecords';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { SEED_CLERK_PREFIX } from './lib/seedPeople';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 0, 15, 14, 0, 0);
const OBSERVED = { suitability: 'experienced_only' as const, surfaceTags: ['glass' as const] };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function seedUser(t: T, subject: string) {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Person`,
      username: subject,
      email: `${subject}@example.test`,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 40,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: T0 - 400 * DAY,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function seedBody(t: T) {
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: [
      {
        source: 'osm' as const,
        states: ['VT'],
        externalId: 'osm/rec',
        osmId: 'osm/rec',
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
  const body = await t.run((ctx) => ctx.db.query('waterBodies').first());
  if (body === null) throw new Error('no body');
  return body._id;
}

const trackPath = {
  type: 'LineString' as const,
  coordinates: Array.from({ length: 20 }, (_, i) => [0.2 + i * 0.03, 0.5]) as number[][],
};

/**
 * Enough of everything that, at a page size of 2, every paging stage takes several pages: three
 * published tracks with notes on their reports and two unpublished (redact clears the notes and erases
 * the unpublished recordings; tracks severs the published), five notifications (erase), three
 * unattached photos (redact erases abandoned uploads) and three a moderator hid (redact clears their
 * captions; photos keeps them, held as evidence), three consent records (consent).
 */
async function seedAccount(t: T, user: Awaited<ReturnType<typeof seedUser>>) {
  const bodyId = await seedBody(t);
  for (let i = 0; i < 5; i++) {
    const activityId = await user.as.mutation(api.gpsActivities.ingestTrack, {
      idempotencyKey: `track-${i}`,
      path: trackPath,
      startTime: T0 - HOUR,
      endTime: T0,
      elapsedSeconds: 3600,
    });
    if (i < 3) {
      await user.as.mutation(api.reports.create, {
        ...OBSERVED,
        waterBodyId: bodyId,
        activityId,
        skateEndTime: T0 + i,
        iceTypes: [{ type: 'black_ice' as const }],
        surfaceTags: [],
        notes: `my cousin's dock, run ${i}`,
      });
    }
  }
  await t.run(async (ctx) => {
    for (let i = 0; i < 5; i++) {
      await ctx.db.insert('notifications', {
        userId: user.id,
        type: 'activity_detected' as const,
        payload: {},
        createdAt: T0 - i,
      });
    }
    for (let i = 0; i < 6; i++) {
      const storageId = await ctx.storage.store(new Blob([`photo-${i}`]));
      await ctx.db.insert('photos', {
        // Hidden by a moderator: held as evidence, kept (its words and place cleared).
        moderationStatus: i >= 3 ? ('hidden' as const) : ('visible' as const),
        storageId,
        thumbStorageId: storageId,
        uploaderId: user.id,
        caption: 'the pond behind my house',
        coord: { lat: 44.5, lng: -73.2 },
        placeOnMap: true,
        createdAt: T0 - i,
      });
    }
    const profile = await ctx.db.get(user.id);
    for (let i = 0; i < 3; i++) {
      await ctx.db.insert('consentRecords', {
        kind: 'questions',
        profileId: user.id,
        clerkUserId: profile?.clerkUserId,
        identity: {
          fullName: `${profile?.username} Person`,
          email: `${profile?.username}@example.test`,
          dateOfBirth: Date.UTC(1990, 0, 1),
        },
        version: KNOW_BEFORE_YOU_GO.version,
        contentHash: KNOW_BEFORE_YOU_GO_SHA256,
        context: 'first_run',
        recordedAt: T0 - (10 - i) * DAY,
        season: 'winter-2025-26',
        surface: { value: 'web', source: 'client_reported' },
        userAgent: { value: 'Mozilla/5.0', source: 'client_reported' },
        ipStatus: 'captured',
        ip: {
          address: '192.0.2.1',
          source: 'clerk_session_activity',
          match: 'client_session',
          fetchedAt: T0 - 10 * DAY,
        },
      });
    }
  });
}

/** What the account holds in the tables the chain touches, counted from the database. */
async function holdings(t: T, userId: Id<'profiles'>) {
  return await t.run(async (ctx) => {
    const reports = await ctx.db
      .query('reports')
      .withIndex('by_author', (q) => q.eq('authorId', userId))
      .collect();
    return {
      notifications: (
        await ctx.db
          .query('notifications')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .collect()
      ).length,
      activities: await ctx.db
        .query('gpsActivities')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .collect(),
      photos: await ctx.db
        .query('photos')
        .withIndex('by_uploader', (q) => q.eq('uploaderId', userId))
        .collect(),
      reportsWithNotes: reports.filter((r) => (r.notes ?? '') !== '').length,
      consent: (
        await ctx.db
          .query('consentRecords')
          .withIndex('by_profile', (q) => q.eq('profileId', userId))
          .collect()
      ).length,
    };
  });
}

async function records(t: T): Promise<Doc<'deletionRecords'>[]> {
  return await t.run((ctx) => ctx.db.query('deletionRecords').collect());
}

/** Drive the chain at `pageSize`, as `finalizeDueDeletions` would hand it out. */
async function finalizePaged(t: T, userId: Id<'profiles'>, pageSize: number) {
  await t.run((ctx) => ctx.db.patch(userId, { deletionRequestedAt: T0 - DELETION_GRACE_MS }));
  await t.mutation(internal.accountDeletion.finalizeAccount, { userId, pageSize });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

const stageOf = (rec: Doc<'deletionRecords'>, stage: DeletionStageRecord['stage']) =>
  rec.stages.find((s) => s.stage === stage);

describe('the chain’s record (D378)', () => {
  test('the chain’s stages are core’s seven, in order', () => {
    expect([...STAGES]).toEqual([...DELETION_STAGES]);
  });

  test('a full chain leaves one record: seven stages, their pages, and counts that match what went', async () => {
    const t = harness();
    const user = await seedUser(t, 'leaver');
    await seedAccount(t, user);
    const before = await holdings(t, user.id);
    expect(before).toMatchObject({ notifications: 5, reportsWithNotes: 3, consent: 3 });
    expect(before.activities).toHaveLength(5);
    expect(before.photos).toHaveLength(6);

    await finalizePaged(t, user.id, 2);

    const after = await holdings(t, user.id);
    expect((await t.run((ctx) => ctx.db.get(user.id)))?.status).toBe('deleted');
    const all = await records(t);
    expect(all).toHaveLength(1);
    const rec = all[0] as Doc<'deletionRecords'>;
    expect(rec.stages.map((s) => s.stage)).toEqual([...DELETION_STAGES]);
    for (const s of rec.stages) {
      expect(s.finishedAt).toBeDefined();
      expect(s.finishedAt as number).toBeGreaterThanOrEqual(s.startedAt);
    }
    // The scheduler's clock moves a millisecond a hop: times are ordered, not equal.
    expect(rec.askedAt).toBe(T0 - DELETION_GRACE_MS);
    expect(rec.startedAt).toBeGreaterThanOrEqual(T0);
    expect(rec.stages[0]?.startedAt).toBe(rec.startedAt);
    expect(rec.finishedAt).toBe(rec.stages.at(-1)?.finishedAt);
    expect(rec.keepUntil).toBe((rec.finishedAt as number) + DELETION_RECORD_KEEP_MS);

    // lock and tombstone: one page, no counts.
    expect(stageOf(rec, 'lock')).toEqual({
      stage: 'lock',
      startedAt: rec.startedAt,
      finishedAt: rec.startedAt,
      pages: 1,
    });
    expect(stageOf(rec, 'tombstone')).toEqual({
      stage: 'tombstone',
      startedAt: rec.finishedAt,
      finishedAt: rec.finishedAt,
      pages: 1,
    });

    // The record's sums are what the tables lost and kept: every row that went is one stage's
    // `deleted`, every row kept but cut from the account one stage's `severed` or `kept`.
    const sum = (key: 'deleted' | 'redacted' | 'severed' | 'kept') =>
      rec.stages.reduce((n, st) => n + (st[key] ?? 0), 0);
    const removed =
      before.notifications -
      after.notifications +
      (before.activities.length - after.activities.length) +
      (before.photos.length - after.photos.length);
    expect(sum('deleted')).toBe(removed);
    expect(sum('severed')).toBe(after.activities.length + before.consent);
    expect(sum('kept')).toBe(after.photos.length);

    // redact: the notes on the three reports and the captions on the three hidden photos cleared;
    // the two unpublished recordings and the three abandoned uploads erased.
    expect(after.reportsWithNotes).toBe(0);
    expect(after.photos.every((p) => p.caption === undefined)).toBe(true);
    expect(stageOf(rec, 'redact')).toMatchObject({ redacted: 6, deleted: 5 });
    expect(stageOf(rec, 'redact')?.pages).toBeGreaterThan(1);
    // erase: the five notifications, 2 + 2 + 1 a page.
    expect(after.notifications).toBe(0);
    expect(stageOf(rec, 'erase')).toMatchObject({ deleted: 5, pages: 3 });
    // tracks: the three published kept and severed, 2 + 1 a page.
    expect(after.activities).toHaveLength(3);
    expect(after.activities.every((a) => a.providerActivityId.startsWith('severed:'))).toBe(true);
    expect(stageOf(rec, 'tracks')).toMatchObject({ deleted: 0, severed: 3, pages: 2 });
    // photos: the three held kept, 2 + 1 a page.
    expect(after.photos).toHaveLength(3);
    expect(stageOf(rec, 'photos')).toMatchObject({ deleted: 0, kept: 3, pages: 2 });
    // consent: three severed, 2 + 1 a page.
    expect(after.consent).toBe(0);
    expect(stageOf(rec, 'consent')).toMatchObject({ severed: 3, pages: 2 });
  });

  test('a sealed record holds nothing that leads back to the person', async () => {
    const t = harness();
    const user = await seedUser(t, 'leaver');
    await seedAccount(t, user);
    // Everything the account was ever known by, read before the tombstone scrubs it.
    const profile = (await t.run((ctx) => ctx.db.get(user.id))) as Doc<'profiles'>;
    const identity = [
      user.id as string,
      profile.username,
      profile.clerkUserId,
      profile.email as string,
      profile.displayName,
      deletedUsername(user.id),
      deletedClerkUserId(user.id),
    ];

    await finalizePaged(t, user.id, 2);

    const [rec] = await records(t);
    expect(rec).toBeDefined();
    expect(rec?.profileId).toBeUndefined();
    expect('profileId' in (rec as object)).toBe(false);
    // No field, at any depth, equals or contains any of them (the record's own id aside).
    const { _id, ...rest } = rec as Doc<'deletionRecords'>;
    const text = JSON.stringify(rest);
    for (const value of identity) expect(text).not.toContain(value);
    // And the chain's lookup finds nothing for the account any more.
    const byProfile = await t.run((ctx) =>
      ctx.db
        .query('deletionRecords')
        .withIndex('by_profile', (q) => q.eq('profileId', user.id))
        .collect(),
    );
    expect(byProfile).toEqual([]);
  });

  test('a re-driven chain opens no second record and keeps one entry a stage', async () => {
    const t = harness();
    const user = await seedUser(t, 'leaver');
    await seedAccount(t, user);
    await t.run((ctx) => ctx.db.patch(user.id, { deletionRequestedAt: T0 - DELETION_GRACE_MS }));
    // Two chains at once, as the hourly lap re-queues a `deleting` account whose chain is merely slow.
    await t.mutation(internal.accountDeletion.finalizeAccount, { userId: user.id, pageSize: 2 });
    await t.mutation(internal.accountDeletion.finalizeAccount, { userId: user.id, pageSize: 2 });
    // And a lock page run again after the first, the way a lost scheduler tick re-drives it.
    await t.mutation(internal.accountDeletion.finalizeAccount, {
      userId: user.id,
      stage: 'lock',
      pageSize: 2,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const all = await records(t);
    expect(all).toHaveLength(1);
    const rec = all[0] as Doc<'deletionRecords'>;
    expect(rec.stages.map((s) => s.stage)).toEqual([...DELETION_STAGES]);
    expect(stageOf(rec, 'lock')?.pages).toBe(3);
    expect(rec.profileId).toBeUndefined();
  });

  test('a chain re-driven from the lock counts its kept rows once, not once a run (B01-8g-1a)', async () => {
    const t = harness();
    const user = await seedUser(t, 'leaver');
    await seedAccount(t, user);
    await t.run((ctx) => ctx.db.patch(user.id, { deletionRequestedAt: T0 - DELETION_GRACE_MS }));
    const page = (stage: DeletionStageRecord['stage']) =>
      t.mutation(internal.accountDeletion.finalizeAccount, {
        userId: user.id,
        stage,
        pageSize: 10,
      });
    // The first run gets as far as the photos (the three held ones kept), then stops; the finalize
    // tick hands the account out again, and the re-run passes the photos a second time.
    await page('lock');
    await page('photos');
    expect(stageOf((await records(t))[0] as Doc<'deletionRecords'>, 'photos')?.kept).toBe(3);
    await page('lock');
    expect(
      stageOf((await records(t))[0] as Doc<'deletionRecords'>, 'photos')?.kept,
    ).toBeUndefined();
    await page('photos');
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const rec = (await records(t))[0] as Doc<'deletionRecords'>;
    expect(stageOf(rec, 'photos')).toMatchObject({ kept: 3, pages: 2 });
    expect(rec.finishedAt).toBeDefined();
  });

  test('finalizeNow, the operator’s lever, is recorded too', async () => {
    const t = harness();
    const user = await seedUser(t, 'now');
    await t.mutation(internal.accountDeletion.finalizeNow, { userId: user.id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const [rec] = await records(t);
    expect(rec?.stages.map((s) => s.stage)).toEqual([...DELETION_STAGES]);
    expect(rec?.askedAt).toBe(T0);
    expect(rec?.finishedAt).toBeGreaterThanOrEqual(T0);
    expect(rec?.profileId).toBeUndefined();
  });

  test('a seed person, and a deletion canceled before its lock, have none', async () => {
    const t = harness();
    const seed = await seedUser(t, `${SEED_CLERK_PREFIX}ada`);
    await t.run((ctx) => ctx.db.patch(seed.id, { deletionRequestedAt: T0 - DELETION_GRACE_MS }));
    await t.mutation(internal.accountDeletion.finalizeAccount, { userId: seed.id });
    const waverer = await seedUser(t, 'waverer');
    await waverer.as.mutation(api.accountDeletion.requestDeletion, {});
    await waverer.as.mutation(api.accountDeletion.cancelDeletion, {});
    await t.mutation(internal.accountDeletion.finalizeAccount, { userId: waverer.id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await records(t)).toEqual([]);
  });

  test('a chain begun before records existed stays unrecorded and still finishes', async () => {
    const t = harness();
    const user = await seedUser(t, 'old');
    await t.run((ctx) =>
      ctx.db.patch(user.id, { deletionRequestedAt: T0 - DELETION_GRACE_MS, status: 'deleting' }),
    );
    // Its lock ran before the deploy: the chain resumes at `redact`.
    await t.mutation(internal.accountDeletion.finalizeAccount, {
      userId: user.id,
      stage: 'redact',
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await t.run((ctx) => ctx.db.get(user.id)))?.status).toBe('deleted');
    expect(await records(t)).toEqual([]);
  });
});

describe('stagesWithPage (pure)', () => {
  const stage = fc.constantFrom(...DELETION_STAGES);
  const page = fc.record(
    {
      deleted: fc.nat(500),
      redacted: fc.nat(500),
      severed: fc.nat(500),
      kept: fc.nat(500),
    },
    { requiredKeys: [] },
  );

  test('any run of pages keeps one entry a stage, in order, with pages and sums that add up', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(stage, page, fc.boolean()), { maxLength: 60 }), (steps) => {
        let stages: DeletionStageRecord[] = [];
        steps.forEach(([s, p, done], i) => {
          stages = stagesWithPage(stages, s, p, done, i);
        });
        expect(stages.length).toBeLessThanOrEqual(DELETION_STAGES.length);
        const order = stages.map((s) => DELETION_STAGES.indexOf(s.stage));
        expect(order).toEqual([...order].sort((a, b) => a - b));
        for (const rec of stages) {
          const mine = steps.filter(([s]) => s === rec.stage);
          expect(rec.pages).toBe(mine.length);
          for (const key of ['deleted', 'redacted', 'severed', 'kept'] as const) {
            const carried = mine.filter(([, p]) => p[key] !== undefined);
            const sum = carried.reduce((n, [, p]) => n + (p[key] ?? 0), 0);
            expect(rec[key]).toBe(carried.length === 0 ? undefined : sum);
          }
          const firstAt = steps.findIndex(([s]) => s === rec.stage);
          expect(rec.startedAt).toBe(firstAt);
          let lastDone = -1;
          steps.forEach(([s, , d], j) => {
            if (s === rec.stage && d) lastDone = j;
          });
          expect(rec.finishedAt).toBe(lastDone === -1 ? undefined : lastDone);
        }
      }),
    );
  });
});

describe('the finalize cron’s report and prune (D376, D378)', () => {
  test('worked only when a chain was started; due, started, overdue and redacting counted', async () => {
    const t = harness();
    // Nothing due: a quiet tick.
    const quiet = await t.mutation(internal.accountDeletion.finalizeDueDeletions, {});
    expect(quiet.cronReport).toEqual({
      worked: false,
      counts: { due: 0, started: 0, overdue: 0, redacting: 0, pruned: 0 },
    });
    // One due (two days past, so overdue), one pending ghost.
    const due = await seedUser(t, 'due');
    await t.run((ctx) =>
      ctx.db.patch(due.id, { deletionRequestedAt: T0 - DELETION_GRACE_MS - 2 * DAY }),
    );
    const ghost = await seedUser(t, 'ghost');
    await t.run((ctx) => ctx.db.patch(ghost.id, { deletionRequestedAt: T0 - DAY }));
    const out = await t.mutation(internal.accountDeletion.finalizeDueDeletions, {});
    expect(out.cronReport).toEqual({
      worked: true,
      counts: { due: 1, started: 1, overdue: 1, redacting: 1, pruned: 0 },
    });
    expect(Object.keys(out.cronReport.counts ?? {}).sort()).toEqual(
      [...RETENTION_COUNTS['finalize account deletions'].keys].sort(),
    );
  });

  test('a tick that only redacts ghosts is quiet', async () => {
    const t = harness();
    const ghost = await seedUser(t, 'ghost');
    await t.run((ctx) => ctx.db.patch(ghost.id, { deletionRequestedAt: T0 - DAY }));
    const out = await t.mutation(internal.accountDeletion.finalizeDueDeletions, {});
    expect(out.cronReport.worked).toBe(false);
    expect(out.cronReport.counts?.redacting).toBe(1);
  });

  test('sealed records are kept 30 days, then the cron’s own tick deletes them, a few at a time', async () => {
    const t = harness();
    const sealed = (keepUntil: number) =>
      t.run((ctx) =>
        ctx.db.insert('deletionRecords', {
          askedAt: keepUntil - DELETION_RECORD_KEEP_MS - DELETION_GRACE_MS,
          startedAt: keepUntil - DELETION_RECORD_KEEP_MS,
          finishedAt: keepUntil - DELETION_RECORD_KEEP_MS,
          stages: [],
          keepUntil,
        }),
      );
    const inside = await sealed(T0 + 1); // finished 29 days and change ago
    const past: Id<'deletionRecords'>[] = [];
    for (let i = 0; i < DELETION_RECORDS_PRUNED_PER_TICK + 2; i++)
      past.push(await sealed(T0 - 1 - i));
    // An open record (no `keepUntil`) sorts first in the index and must never match.
    const user = await seedUser(t, 'running');
    const open = await t.run((ctx) =>
      ctx.db.insert('deletionRecords', {
        profileId: user.id,
        askedAt: T0 - DELETION_GRACE_MS,
        startedAt: T0,
        stages: [],
      }),
    );

    const first = await t.mutation(internal.accountDeletion.finalizeDueDeletions, {});
    expect(first.pruned).toBe(DELETION_RECORDS_PRUNED_PER_TICK);
    // A tick that only deleted sealed records changed something: a run with its count (B01-8g-1a).
    expect(first.cronReport).toEqual({
      worked: true,
      counts: {
        due: 0,
        started: 0,
        overdue: 0,
        redacting: 0,
        pruned: DELETION_RECORDS_PRUNED_PER_TICK,
      },
    });
    const second = await t.mutation(internal.accountDeletion.finalizeDueDeletions, {});
    expect(second.pruned).toBe(2);
    const left = (await records(t)).map((r) => r._id);
    expect(new Set(left)).toEqual(new Set([inside, open]));
  });

  test('a record sealed by a real chain is still there on day 29 and gone after day 30', async () => {
    const t = harness();
    const user = await seedUser(t, 'leaver');
    await t.mutation(internal.accountDeletion.finalizeNow, { userId: user.id });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    vi.setSystemTime(T0 + 29 * DAY);
    await t.mutation(internal.accountDeletion.finalizeDueDeletions, {});
    expect(await records(t)).toHaveLength(1);
    // The chain's hops moved the clock a few milliseconds: an hour past day 30 is past its keep.
    vi.setSystemTime(T0 + 30 * DAY + HOUR);
    await t.mutation(internal.accountDeletion.finalizeDueDeletions, {});
    expect(await records(t)).toEqual([]);
  });
});
