/**
 * **Machinery › Retention's own reads** (B01-8g-1, D377, D378): `waiting` (what three crons have due,
 * capped) and `deletions` (*Account deletions* as the founder ruled it): the gates, the bounds, the
 * caller's clock, and **who sees a handle** — only a viewer with `people.read`, only while the account
 * exists, never from a finalized chain's record.
 */

import {
  DELETION_GRACE_MS,
  DELETION_RECORD_KEEP_MS,
  MACHINERY_READ_SLACK_MS,
  seasonOf,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import {
  type DeletionsFacts,
  deletionsViewOf,
  RETENTION_DELETIONS_LISTED,
  RETENTION_DEPARTED_CAP,
  RETENTION_WAITING_CAP,
} from './machineryRetention';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 11, 1, 13, 0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type ProfileFields = Partial<Omit<Doc<'profiles'>, '_id' | '_creationTime'>>;

async function seedPerson(
  t: T,
  subject: string,
  role: 'member' | 'moderator' | 'admin' = 'member',
  extra: ProfileFields = {},
): Promise<Id<'profiles'>> {
  return await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Person`,
      username: subject,
      email: `${subject}@example.test`,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: T0 - 400 * DAY,
      ...extra,
    }),
  );
}

async function staff(t: T, role: 'moderator' | 'admin') {
  await seedPerson(t, `staff-${role}`, role);
  return t.withIdentity({ subject: `staff-${role}` });
}

// ─── waiting ────────────────────────────────────────────────────────────────────────────────────

describe('waiting', () => {
  test('is machinery.read: a moderator is refused', async () => {
    const t = harness();
    const mod = await staff(t, 'moderator');
    await expect(mod.query(api.machineryRetention.waiting, {})).rejects.toThrow();
    await expect(mod.query(api.machineryRetention.deletions, {})).rejects.toThrow();
  });

  test('counts what is due on the caller’s clock, and only what is due', async () => {
    const t = harness();
    const owner = await seedPerson(t, 'owner');
    await t.run(async (ctx) => {
      for (const expiresAt of [T0 - DAY, T0 - MINUTE, T0 + HOUR]) {
        await ctx.db.insert('dataExports', {
          userId: owner,
          status: 'ready' as const,
          requestedAt: T0 - 31 * DAY,
          expiresAt,
        });
      }
      const storageId = await ctx.storage.store(new Blob(['x']));
      // Due, due at the instant, not yet due, and three photos with no clock at all (sorted first).
      for (const purgeAt of [T0 - DAY, T0, T0 + HOUR, undefined, undefined, undefined]) {
        await ctx.db.insert('photos', {
          moderationStatus: 'removed' as const,
          storageId,
          thumbStorageId: storageId,
          uploaderId: owner,
          placeOnMap: false,
          createdAt: T0 - 40 * DAY,
          ...(purgeAt !== undefined ? { purgeAt } : {}),
        });
      }
    });
    // Departed: never swept, swept last season (both due), swept this season (not), and a live
    // account with no season mark (not departed).
    const season = seasonOf(T0);
    await seedPerson(t, 'gone1', 'member', { status: 'deleted' });
    await seedPerson(t, 'gone2', 'member', {
      status: 'deleted',
      photosExpiredForSeason: season - 1,
    });
    await seedPerson(t, 'gone3', 'member', { status: 'deleted', photosExpiredForSeason: season });
    const admin = await staff(t, 'admin');
    const out = await admin.query(api.machineryRetention.waiting, { now: T0 });
    expect(out).toEqual({
      answeredAt: T0,
      waiting: {
        'sweep expired exports': { n: 2, capped: false },
        'purge removed photos': { n: 2, capped: false },
        'expire departed skaters photos': { n: 2, capped: false },
      },
    });
    // An hour on, by the caller's clock (inside the slack), the next export and photo are due too.
    vi.setSystemTime(T0 + HOUR + MINUTE);
    const later = await admin.query(api.machineryRetention.waiting, { now: T0 + HOUR + MINUTE });
    expect(later.waiting['sweep expired exports']).toEqual({ n: 3, capped: false });
    expect(later.waiting['purge removed photos']).toEqual({ n: 3, capped: false });
    // A clock far from the server's is not believed.
    const skewed = await admin.query(api.machineryRetention.waiting, {
      now: T0 + HOUR + MINUTE - 10 * MACHINERY_READ_SLACK_MS,
    });
    expect(skewed.answeredAt).not.toBe(T0 + HOUR + MINUTE - 10 * MACHINERY_READ_SLACK_MS);
  });

  test('every count stops one past its cap', async () => {
    const t = harness();
    const owner = await seedPerson(t, 'owner');
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(['x']));
      for (let i = 0; i < RETENTION_WAITING_CAP + 20; i++) {
        await ctx.db.insert('dataExports', {
          userId: owner,
          status: 'ready' as const,
          requestedAt: T0 - 31 * DAY,
          expiresAt: T0 - 1 - i,
        });
        await ctx.db.insert('photos', {
          moderationStatus: 'removed' as const,
          storageId,
          thumbStorageId: storageId,
          uploaderId: owner,
          placeOnMap: false,
          createdAt: T0 - 40 * DAY,
          purgeAt: T0 - 1 - i,
        });
      }
    });
    for (let i = 0; i < RETENTION_DEPARTED_CAP + 5; i++) {
      await seedPerson(t, `gone${i}`, 'member', { status: 'deleted' });
    }
    const admin = await staff(t, 'admin');
    const out = await admin.query(api.machineryRetention.waiting, { now: T0 });
    expect(out.waiting).toEqual({
      'sweep expired exports': { n: RETENTION_WAITING_CAP, capped: true },
      'purge removed photos': { n: RETENTION_WAITING_CAP, capped: true },
      'expire departed skaters photos': { n: RETENTION_DEPARTED_CAP, capped: true },
    });
  });
});

// ─── deletions ──────────────────────────────────────────────────────────────────────────────────

describe('deletions', () => {
  /** A waiting person, a running chain (with its record), an overdue one, and a finalized chain. */
  async function seedDeletions(t: T) {
    const waiting = await seedPerson(t, 'waverly', 'member', {
      deletionRequestedAt: T0 - 10 * DAY,
    });
    const later = await seedPerson(t, 'lateasker', 'member', { deletionRequestedAt: T0 - DAY });
    await seedPerson(t, 'stayer'); // never asked: must never read as waiting
    const running = await seedPerson(t, 'runner', 'member', {
      deletionRequestedAt: T0 - DELETION_GRACE_MS - 2 * DAY,
      status: 'deleting',
    });
    await t.run(async (ctx) => {
      await ctx.db.insert('deletionRecords', {
        profileId: running,
        askedAt: T0 - DELETION_GRACE_MS - 2 * DAY,
        startedAt: T0 - HOUR,
        stages: [
          { stage: 'lock', startedAt: T0 - HOUR, finishedAt: T0 - HOUR, pages: 1 },
          { stage: 'redact', startedAt: T0 - HOUR, pages: 3, redacted: 4 },
        ],
      });
      await ctx.db.insert('jobFailures', {
        job: 'finalizeDeletions',
        key: running,
        attempts: 1,
        errorClass: 'Overdue',
        firstFailedAt: T0 - DAY,
        lastFailedAt: T0 - HOUR,
      });
    });
    return { waiting, later, running };
  }

  test('lists waiting and running people by handle for an admin, with the counts', async () => {
    const t = harness();
    const ids = await seedDeletions(t);
    // A finalized chain, end to end: the record sealed, nobody named.
    const leaver = await seedPerson(t, 'leaver');
    await t.mutation(internal.accountDeletion.finalizeNow, { userId: leaver });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    vi.setSystemTime(T0);
    const admin = await staff(t, 'admin');
    const out = await admin.query(api.machineryRetention.deletions, { now: T0 });
    expect(out.seesPeople).toBe(true);
    expect(out.waiting).toEqual({
      count: { n: 2, capped: false },
      firstDueAt: T0 - 10 * DAY + DELETION_GRACE_MS,
      people: [
        {
          profileId: ids.waiting,
          handle: '@waverly',
          askedAt: T0 - 10 * DAY,
          dueAt: T0 - 10 * DAY + DELETION_GRACE_MS,
        },
        {
          profileId: ids.later,
          handle: '@lateasker',
          askedAt: T0 - DAY,
          dueAt: T0 - DAY + DELETION_GRACE_MS,
        },
      ],
    });
    expect(out.running).toEqual({
      count: { n: 1, capped: false },
      people: [
        {
          profileId: ids.running,
          handle: '@runner',
          askedAt: T0 - DELETION_GRACE_MS - 2 * DAY,
          dueAt: T0 - 2 * DAY,
          startedAt: T0 - HOUR,
          stage: 'redact',
        },
      ],
    });
    expect(out.overdue).toEqual({ n: 1, capped: false });
    expect(out.finalized.count).toEqual({ n: 1, capped: false });
    const [fin] = out.finalized.records;
    expect(fin?.stages.map((s) => s.stage)).toEqual([
      'lock',
      'redact',
      'erase',
      'tracks',
      'photos',
      'consent',
      'tombstone',
    ]);
    // The finalized chain names nobody: not the handle, the Clerk subject, the email, nor the id.
    const text = JSON.stringify(out.finalized);
    for (const v of [leaver as string, 'leaver', '@leaver', 'leaver@example.test']) {
      expect(text).not.toContain(v);
    }
  });

  test('a chain begun before records existed reads as running with no stage', async () => {
    const t = harness();
    const id = await seedPerson(t, 'old', 'member', {
      deletionRequestedAt: T0 - DELETION_GRACE_MS,
      status: 'deleting',
    });
    const admin = await staff(t, 'admin');
    const out = await admin.query(api.machineryRetention.deletions, { now: T0 });
    expect(out.running.people).toEqual([
      {
        profileId: id,
        handle: '@old',
        askedAt: T0 - DELETION_GRACE_MS,
        dueAt: T0,
        startedAt: null,
        stage: null,
      },
    ]);
    expect(out.waiting.count).toEqual({ n: 0, capped: false });
  });

  test('finalized reads only the last 30 days of sealed records, newest first', async () => {
    const t = harness();
    const sealed = (finishedAt: number) =>
      t.run((ctx) =>
        ctx.db.insert('deletionRecords', {
          askedAt: finishedAt - DELETION_GRACE_MS,
          startedAt: finishedAt - HOUR,
          finishedAt,
          stages: [],
          keepUntil: finishedAt + DELETION_RECORD_KEEP_MS,
        }),
      );
    const old = await sealed(T0 - DELETION_RECORD_KEEP_MS - HOUR); // past 30 days, not yet pruned
    const a = await sealed(T0 - 5 * DAY);
    const b = await sealed(T0 - DAY);
    const admin = await staff(t, 'admin');
    const out = await admin.query(api.machineryRetention.deletions, { now: T0 });
    expect(out.finalized.records.map((r) => r.recordId)).toEqual([b, a]);
    expect(out.finalized.records.map((r) => r.recordId)).not.toContain(old);
  });

  test('lists stop at their cap, and a page of running chains never crowds out the waiting', async () => {
    const t = harness();
    for (let i = 0; i < RETENTION_DELETIONS_LISTED + 4; i++) {
      await seedPerson(t, `asker${i}`, 'member', { deletionRequestedAt: T0 - DAY - i });
    }
    for (let i = 0; i < RETENTION_DELETIONS_LISTED + 2; i++) {
      await seedPerson(t, `runner${i}`, 'member', {
        deletionRequestedAt: T0 - DELETION_GRACE_MS - i,
        status: 'deleting',
      });
    }
    const admin = await staff(t, 'admin');
    const noTally = await admin.query(api.machineryRetention.deletions, { now: T0 });
    expect(noTally.waiting.people).toHaveLength(RETENTION_DELETIONS_LISTED);
    expect(noTally.running.people).toHaveLength(RETENTION_DELETIONS_LISTED);
    expect(noTally.running.count).toEqual({ n: RETENTION_DELETIONS_LISTED, capped: true });
    expect(noTally.waiting.count.capped).toBe(true);
  });

  test('past the listed cap, the waiting count is People’s Leaving less the running', () => {
    const profile = (i: number, status: Doc<'profiles'>['status']) => ({
      _id: `p${i}` as Id<'profiles'>,
      username: `u${i}`,
      status,
      deletionRequestedAt: T0 - DAY - i,
    });
    const facts: DeletionsFacts = {
      now: T0,
      // The oldest asks are the running ones; the range read one past the cap.
      requested: [
        ...Array.from({ length: 3 }, (_, i) => profile(i, 'deleting')),
        ...Array.from({ length: RETENTION_DELETIONS_LISTED - 2 }, (_, i) =>
          profile(i + 3, 'active'),
        ),
      ],
      requestedFull: true,
      leaving: 80,
      running: Array.from({ length: 3 }, (_, i) => ({
        profile: profile(i, 'deleting'),
        record: null,
      })),
      overdue: 0,
      finalized: [],
    };
    const view = deletionsViewOf(facts, true);
    expect(view.waiting.count).toEqual({ n: 77, capped: false });
    expect(view.waiting.firstDueAt).toBe(T0 - DAY - 3 + DELETION_GRACE_MS);
  });

  test('a viewer without people.read sees counts and dates, never a handle', async () => {
    const t = harness();
    await seedDeletions(t);
    const admin = await staff(t, 'admin');
    const shown = await admin.query(api.machineryRetention.deletions, { now: T0 });
    // An admin without people.read can't exist today: the same facts, built for such a viewer.
    const facts: DeletionsFacts = await t.run(async (ctx) => {
      const requested = await ctx.db
        .query('profiles')
        .withIndex('by_deletion_requested_at', (q) => q.gt('deletionRequestedAt', 0))
        .collect();
      const deleting = await ctx.db
        .query('profiles')
        .withIndex('by_status', (q) => q.eq('status', 'deleting'))
        .collect();
      const running = [];
      for (const profile of deleting) {
        const record = await ctx.db
          .query('deletionRecords')
          .withIndex('by_profile', (q) => q.eq('profileId', profile._id))
          .first();
        running.push({ profile, record });
      }
      return {
        now: T0,
        requested,
        requestedFull: false,
        leaving: null,
        running,
        overdue: 1,
        finalized: [],
      };
    });
    const hidden = deletionsViewOf(facts, false);
    expect(hidden.seesPeople).toBe(false);
    expect(hidden.waiting.people.map((p) => p.handle)).toEqual([null, null]);
    expect(hidden.running.people.map((p) => p.handle)).toEqual([null]);
    const text = JSON.stringify(hidden);
    for (const name of ['waverly', 'lateasker', 'runner']) expect(text).not.toContain(name);
    // Everything else is what the admin sees.
    const strip = (v: typeof shown) => ({
      ...v,
      seesPeople: null,
      waiting: { ...v.waiting, people: v.waiting.people.map((p) => ({ ...p, handle: null })) },
      running: { ...v.running, people: v.running.people.map((p) => ({ ...p, handle: null })) },
    });
    expect(strip(hidden)).toEqual(strip(shown));
  });
});

// ─── Size ───────────────────────────────────────────────────────────────────────────────────────

/**
 * The cost table's bytes: what each call reads, by its documents' JSON size (the bandwidth a call is
 * billed by), on a typical day and with every range at its cap.
 */
test('size: waiting and deletions, typical and worst', async () => {
  const sizes: Record<string, { waiting: number; deletions: number }> = {};
  for (const shape of ['typical', 'worst'] as const) {
    const t = harness();
    const worst = shape === 'worst';
    const owner = await seedPerson(t, 'owner');
    const n = (typical: number, cap: number) => (worst ? cap + 1 : typical);
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(['x']));
      for (let i = 0; i < n(3, RETENTION_WAITING_CAP); i++) {
        await ctx.db.insert('dataExports', {
          userId: owner,
          status: 'ready' as const,
          storageId,
          sizeBytes: 12_345_678,
          photoCount: 120,
          emailedAt: T0 - 31 * DAY,
          requestedAt: T0 - 31 * DAY,
          readyAt: T0 - 31 * DAY,
          expiresAt: T0 - 1 - i,
        });
        await ctx.db.insert('photos', {
          moderationStatus: 'removed' as const,
          storageId,
          thumbStorageId: storageId,
          uploaderId: owner,
          placeOnMap: false,
          createdAt: T0 - 40 * DAY,
          purgeAt: T0 - 1 - i,
        });
      }
    });
    for (let i = 0; i < n(2, RETENTION_DEPARTED_CAP); i++) {
      await seedPerson(t, `gone${i}`, 'member', { status: 'deleted' });
    }
    for (let i = 0; i < n(3, RETENTION_DELETIONS_LISTED); i++) {
      await seedPerson(t, `asker${i}`, 'member', { deletionRequestedAt: T0 - DAY - i });
    }
    for (let i = 0; i < n(1, RETENTION_DELETIONS_LISTED); i++) {
      const id = await seedPerson(t, `runner${i}`, 'member', {
        deletionRequestedAt: T0 - DELETION_GRACE_MS - i,
        status: 'deleting',
      });
      await t.run((ctx) =>
        ctx.db.insert('deletionRecords', {
          profileId: id,
          askedAt: T0 - DELETION_GRACE_MS - i,
          startedAt: T0 - HOUR,
          stages: [{ stage: 'lock', startedAt: T0 - HOUR, finishedAt: T0 - HOUR, pages: 1 }],
        }),
      );
    }
    const stage = (s: Doc<'deletionRecords'>['stages'][number]['stage']) => ({
      stage: s,
      startedAt: T0 - DAY,
      finishedAt: T0 - DAY,
      pages: 12,
      deleted: 1234,
      redacted: 56,
      severed: 7,
      kept: 8,
    });
    await t.run(async (ctx) => {
      for (let i = 0; i < n(2, RETENTION_DELETIONS_LISTED); i++) {
        await ctx.db.insert('deletionRecords', {
          askedAt: T0 - 31 * DAY,
          startedAt: T0 - DAY,
          finishedAt: T0 - DAY + i,
          stages: (
            ['lock', 'redact', 'erase', 'tracks', 'photos', 'consent', 'tombstone'] as const
          ).map(stage),
          keepUntil: T0 + 29 * DAY,
        });
      }
    });
    const admin = await staff(t, 'admin');
    const w = await admin.query(api.machineryRetention.waiting, { now: T0 });
    const d = await admin.query(api.machineryRetention.deletions, { now: T0 });
    expect(w.answeredAt).toBe(T0);
    expect(d.answeredAt).toBe(T0);
    sizes[shape] = await t.run(async (ctx) => {
      const size = (docs: unknown[]) =>
        docs.reduce<number>((acc, doc) => acc + JSON.stringify(doc).length, 0);
      const waiting =
        size(await ctx.db.query('dataExports').take(RETENTION_WAITING_CAP + 1)) +
        size(
          await ctx.db
            .query('photos')
            .withIndex('by_purge_at', (q) => q.gt('purgeAt', 0))
            .take(RETENTION_WAITING_CAP + 1),
        ) +
        size(
          await ctx.db
            .query('profiles')
            .withIndex('by_status', (q) => q.eq('status', 'deleted'))
            .take(RETENTION_DEPARTED_CAP + 1),
        );
      const deletions =
        size(
          await ctx.db
            .query('profiles')
            .withIndex('by_deletion_requested_at', (q) => q.gt('deletionRequestedAt', 0))
            .take(2 * (RETENTION_DELETIONS_LISTED + 1)),
        ) +
        size(
          await ctx.db
            .query('profiles')
            .withIndex('by_status', (q) => q.eq('status', 'deleting'))
            .take(RETENTION_DELETIONS_LISTED + 1),
        ) +
        size(await ctx.db.query('deletionRecords').collect()) +
        size(await ctx.db.query('jobFailures').collect());
      return { waiting, deletions };
    });
  }
  console.log(`machineryRetention bytes read a call: ${JSON.stringify(sizes)}`);
  expect(sizes.typical?.waiting).toBeLessThan(20 * 1024);
  expect(sizes.typical?.deletions).toBeLessThan(10 * 1024);
  expect(sizes.worst?.waiting).toBeLessThan(256 * 1024);
  expect(sizes.worst?.deletions).toBeLessThan(256 * 1024);
});
