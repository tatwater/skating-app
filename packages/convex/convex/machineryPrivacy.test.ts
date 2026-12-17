/**
 * **Machinery › Privacy's own reads** (B01-8i, board 6.11): `head` (what each kind has waiting out its
 * 30 days and due now, the next due, the consent record's purges and readings) and `settlements` (the
 * photo settlements owed): the gate, the caller's clock, the optional-index traps, the caps, and —
 * as a property — the head's totals are the kinds' sums, capped when any kind is; and *Held back*
 * (Ma284): not counted until its rows' backfill has finished, then each kind's rows as the clock's
 * writer keeps them. No person is named: an uploader is an id.
 */

import { MACHINERY_READ_SLACK_MS } from '@skating/core';
import { getDocumentSize } from 'convex/values';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import { READING_TTL_MS } from './consent';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { CHARGED_QUERY_BUDGET, DOC_MAX } from './lib/readBudget';
import {
  cappedOf,
  PRIVACY_COUNT_CAP,
  PRIVACY_FIRST_ROWS_WORST,
  PRIVACY_HEAVY_CAP,
  PRIVACY_KINDS,
  PRIVACY_OWED_LISTED,
  sumCapped,
} from './machineryPrivacy';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest({ schema, modules, transactionLimits: true });
type T = ReturnType<typeof harness>;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2027, 0, 14, 12, 7);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

async function seedProfile(
  t: T,
  subject: string,
  role: 'member' | 'moderator' | 'admin' = 'member',
): Promise<Id<'profiles'>> {
  return t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Person`,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: T0 - 400 * DAY,
    }),
  );
}

async function admin(t: T) {
  await seedProfile(t, 'staff-admin', 'admin');
  return t.withIdentity({ subject: 'staff-admin' });
}

async function seedBody(t: T): Promise<Id<'waterBodies'>> {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Lake Morey',
      searchText: 'Lake Morey',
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
      createdAt: T0 - 400 * DAY,
    }),
  );
}

/** Flags their filer took back, on the clock at each of `clocks` (`undefined`: no clock, as held). */
async function seedFlags(t: T, clocks: readonly (number | undefined)[]) {
  const filer = await seedProfile(t, `filer-${Math.random()}`);
  const body = await seedBody(t);
  await t.run(async (ctx) => {
    for (const eraseAt of clocks) {
      await ctx.db.insert('contentFlags', {
        flaggerId: filer,
        targetType: 'waterbody',
        targetId: body,
        reason: 'no_public_access',
        status: 'retracted',
        origin: 'user',
        retractedAt: T0 - 5 * DAY,
        ...(eraseAt !== undefined ? { eraseAt } : {}),
        createdAt: T0 - 6 * DAY,
      });
    }
  });
}

/** Access alerts their author retracted, on the clock at each of `clocks`. */
async function seedAlerts(t: T, clocks: readonly number[]) {
  const author = await seedProfile(t, `author-${Math.random()}`);
  const body = await seedBody(t);
  await t.run(async (ctx) => {
    for (const eraseAt of clocks) {
      await ctx.db.insert('accessAlerts', {
        targetType: 'put_in' as const,
        waterBodyId: body,
        reason: 'not_plowed' as const,
        kind: 'blocker' as const,
        createdByUserId: author,
        createdAt: T0 - 6 * DAY,
        season: 2026,
        status: 'retracted' as const,
        retractedByUserId: author,
        retractedAt: T0 - 5 * DAY,
        eraseAt,
        confirmCount: 0,
        denyCount: 0,
      });
    }
  });
}

describe('the gate and the clock', () => {
  test('both reads wait on machinery.read: a member and a moderator are refused', async () => {
    const t = harness();
    await seedProfile(t, 'member');
    await seedProfile(t, 'mod', 'moderator');
    for (const subject of ['member', 'mod']) {
      const as = t.withIdentity({ subject });
      await expect(as.query(api.machineryPrivacy.head, {})).rejects.toThrow();
      await expect(as.query(api.machineryPrivacy.settlements, {})).rejects.toThrow();
    }
  });

  test('the caller’s clock within the slack; past it, the server’s', async () => {
    const t = harness();
    const as = await admin(t);
    const near = T0 - MACHINERY_READ_SLACK_MS / 2;
    expect((await as.query(api.machineryPrivacy.head, { now: near })).answeredAt).toBe(near);
    // Further back than the slack: held to the slack's edge (the harness's clock ticks per call).
    const far = T0 - 10 * MACHINERY_READ_SLACK_MS;
    const held = (await as.query(api.machineryPrivacy.head, { now: far })).answeredAt;
    expect(held).toBeGreaterThanOrEqual(T0 - MACHINERY_READ_SLACK_MS);
    expect(held).toBeLessThan(T0 - MACHINERY_READ_SLACK_MS + 1_000);
  });
});

/** A catalog polygon of `rings` rings of 4,000 points: about 80 KB a ring, under the array cap. */
const bigPolygon = (rings: number) => ({
  type: 'Polygon' as const,
  coordinates: Array.from({ length: rings }, (_, r) =>
    Array.from({ length: 4_000 }, (_, i) => [r + i / 4_000, ((i * 7) % 4_000) / 4_000]),
  ),
});

/** Withdrawn requests, each holding a catalog polygon of `rings` rings, on the clock at `clocks`. */
async function seedRequests(t: T, clocks: readonly number[], rings: number) {
  const requester = await seedProfile(t, `requester-${Math.random()}`);
  const polygon = bigPolygon(rings);
  // A few to a transaction: each near a MiB, and a transaction writes at most 16.
  for (let i = 0; i < clocks.length; i += 8) {
    await t.run(async (ctx) => {
      for (const eraseAt of clocks.slice(i, i + 8)) {
        await ctx.db.insert('waterBodyRequests', {
          kind: 'admit',
          status: 'retracted',
          requesterId: requester,
          coord: { lat: 44.1, lng: -72.3 },
          candidate: {
            source: '3dhp' as const,
            externalId: `x-${eraseAt}-${Math.random()}`,
            name: 'Barn Pond',
            featureType: 390,
            polygon,
            bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
            centroid: { lat: 0.5, lng: 0.5 },
            surfaceAreaSqM: 1000,
            serviceUrl: 'https://example.test',
            fetchedAt: T0 - 9 * DAY,
          },
          retractedAt: T0 - 5 * DAY,
          eraseAt,
          createdAt: T0 - 9 * DAY,
        });
      }
    });
  }
}

/** Reports their author withdrew, on the clock at each of `clocks`. */
async function seedReports(t: T, clocks: readonly number[]) {
  const author = await seedProfile(t, `reporter-${Math.random()}`);
  const body = await seedBody(t);
  await t.run(async (ctx) => {
    for (const eraseAt of clocks) {
      await ctx.db.insert('reports', {
        authorId: author,
        waterBodyId: body,
        point: { lat: 0.4321, lng: 0.8765 },
        skateEndTime: T0 - 6 * DAY,
        reportTime: T0 - 6 * DAY,
        source: 'native' as const,
        iceTypes: [{ type: 'black_ice' as const }],
        surfaceTags: [],
        photoIds: [],
        moderationStatus: 'visible' as const,
        hazardIdsCreated: [],
        eraseAt,
        createdAt: T0 - 6 * DAY,
        updatedAt: T0 - 5 * DAY,
      });
    }
  });
}

describe('head', () => {
  test('an empty corpus: every kind listed in the page’s order, all zero, nothing due', async () => {
    const t = harness();
    const as = await admin(t);
    const head = await as.query(api.machineryPrivacy.head, { now: T0 });
    expect(head.kinds.map((k) => k.kind)).toEqual([
      'report',
      'post',
      'comment',
      'hazard',
      'contentFlag',
      'waterBodyRequest',
      'accessAlert',
    ]);
    expect(head.waiting).toEqual({ n: 0, capped: false });
    expect(head.due).toEqual({ n: 0, capped: false });
    expect(head.firstDueAt).toBeNull();
    expect(head.consent).toEqual({
      due: { n: 0, capped: false },
      firstPurgeAt: null,
      readingsDue: { n: 0, capped: false },
    });
  });

  test('waiting and due split at now; an item with no clock (held) is in neither', async () => {
    const t = harness();
    const as = await admin(t);
    await seedFlags(t, [T0 + 3 * DAY, T0 + DAY, T0 - HOUR, T0, undefined, undefined]);
    await seedAlerts(t, [T0 + 2 * DAY]);
    const head = await as.query(api.machineryPrivacy.head, { now: T0 });
    const flags = head.kinds.find((k) => k.kind === 'contentFlag');
    expect(flags).toEqual({
      kind: 'contentFlag',
      waiting: { n: 2, capped: false },
      due: { n: 2, capped: false },
      nextDueAt: T0 + DAY,
      // Not counted until the held-back backfill has run.
      held: null,
    });
    expect(head.waiting).toEqual({ n: 3, capped: false });
    expect(head.due).toEqual({ n: 2, capped: false });
    // The first due across the kinds.
    expect(head.firstDueAt).toBe(T0 + DAY);
  });

  test('a kind past its cap says so, and so does the total', async () => {
    const t = harness();
    const as = await admin(t);
    await seedFlags(
      t,
      Array.from({ length: PRIVACY_COUNT_CAP + 1 }, (_, i) => T0 + (i + 1) * HOUR),
    );
    const head = await as.query(api.machineryPrivacy.head, { now: T0 });
    const flags = head.kinds.find((k) => k.kind === 'contentFlag');
    expect(flags?.waiting).toEqual({ n: PRIVACY_COUNT_CAP, capped: true });
    expect(head.waiting).toEqual({ n: PRIVACY_COUNT_CAP, capped: true });
  });

  test('the consent record: due purges and the first purge, never a live record (no purgeAt)', async () => {
    const t = harness();
    const as = await admin(t);
    const record = (purgeAt?: number) => ({
      kind: 'terms' as const,
      identity: { fullName: 'X', dateOfBirth: Date.UTC(1990, 0, 1) },
      version: 'v1',
      contentHash: 'h',
      context: 'first_run' as const,
      recordedAt: T0 - 3000 * DAY,
      surface: { value: 'web' as const, source: 'client_reported' as const },
      ipStatus: 'unavailable' as const,
      ...(purgeAt !== undefined ? { severedAt: purgeAt - 2191 * DAY, purgeAt } : {}),
    });
    await t.run(async (ctx) => {
      for (let i = 0; i < 3; i++) await ctx.db.insert('consentRecords', record());
      await ctx.db.insert('consentRecords', record(T0 + 2000 * DAY));
      await ctx.db.insert('termsReadings', {
        clerkUserId: 'user_a',
        termsVersion: 'v1',
        openedAt: T0 - READING_TTL_MS - DAY,
        surface: 'web',
      });
      await ctx.db.insert('termsReadings', {
        clerkUserId: 'user_b',
        termsVersion: 'v1',
        openedAt: T0 - DAY,
        surface: 'web',
      });
    });
    let head = await as.query(api.machineryPrivacy.head, { now: T0 });
    expect(head.consent).toEqual({
      due: { n: 0, capped: false },
      firstPurgeAt: T0 + 2000 * DAY,
      readingsDue: { n: 1, capped: false },
    });
    await t.run((ctx) => ctx.db.insert('consentRecords', record(T0 - DAY)));
    head = await as.query(api.machineryPrivacy.head, { now: T0 });
    expect(head.consent.due).toEqual({ n: 1, capped: false });
    expect(head.consent.firstPurgeAt).toBe(T0 - DAY);
  });

  test('withdrawn requests near a MiB each: read within one budget, counted as floors; the rest whole', async () => {
    const t = harness();
    const as = await admin(t);
    // 40 requests of about 0.9 MiB: the old capped reads took 52 rows, past the 16 MiB a query reads.
    const rings = 11;
    expect(getDocumentSize(bigPolygon(rings))).toBeGreaterThan(0.8 * DOC_MAX);
    const waitingClocks = Array.from({ length: 20 }, (_, i) => T0 + (i + 1) * HOUR);
    await seedRequests(t, waitingClocks, rings);
    await seedRequests(
      t,
      Array.from({ length: 20 }, (_, i) => T0 - (i + 1) * HOUR),
      rings,
    );
    // A small-rowed kind and a lighter heavy one beside them: neither starved.
    await seedFlags(t, [T0 + DAY, T0 + 2 * DAY, T0 - DAY]);
    await seedReports(t, [T0 + 30 * HOUR]);
    const head = await as.query(api.machineryPrivacy.head, { now: T0 });
    const requests = head.kinds.find((k) => k.kind === 'waterBodyRequest');
    expect(requests?.waiting.capped).toBe(true);
    expect(requests?.due.capped).toBe(true);
    expect(requests?.waiting.n).toBeGreaterThanOrEqual(1);
    expect(requests?.due.n).toBeGreaterThanOrEqual(1);
    // In turn: the two ranges share what is left, a row apart at most.
    expect(Math.abs((requests?.waiting.n ?? 0) - (requests?.due.n ?? 0))).toBeLessThanOrEqual(1);
    // The next due is the range's own first row, always read.
    expect(requests?.nextDueAt).toBe(T0 + HOUR);
    expect(head.kinds.find((k) => k.kind === 'contentFlag')).toMatchObject({
      waiting: { n: 2, capped: false },
      due: { n: 1, capped: false },
    });
    expect(head.kinds.find((k) => k.kind === 'report')).toMatchObject({
      waiting: { n: 1, capped: false },
      due: { n: 0, capped: false },
      nextDueAt: T0 + 30 * HOUR,
    });
    // A floor in any kind is a floor in the total.
    expect(head.waiting.capped).toBe(true);
    expect(head.firstDueAt).toBe(T0 + HOUR);
  }, 60_000);

  test('every range’s first row fits the budget at the document limit, so none reads as empty', () => {
    expect(PRIVACY_FIRST_ROWS_WORST).toBeLessThanOrEqual(CHARGED_QUERY_BUDGET);
  });

  test('a heavy range read a row at a time crosses ties on one clock, to its cap', async () => {
    const t = harness();
    const as = await admin(t);
    // One withdrawal stamps its items alike: 30 Reports on two clocks.
    await seedReports(t, [
      ...Array.from({ length: 20 }, () => T0 + DAY),
      ...Array.from({ length: 10 }, () => T0 + 2 * DAY),
    ]);
    await seedReports(
      t,
      Array.from({ length: 3 }, () => T0 - DAY),
    );
    const head = await as.query(api.machineryPrivacy.head, { now: T0 });
    expect(head.kinds.find((k) => k.kind === 'report')).toEqual({
      kind: 'report',
      waiting: { n: PRIVACY_HEAVY_CAP, capped: true },
      due: { n: 3, capped: false },
      nextDueAt: T0 + DAY,
      held: null,
    });
  });

  test('the consent purges and the terms readings cross ties on their clocks too', async () => {
    const t = harness();
    const as = await admin(t);
    await t.run(async (ctx) => {
      for (let i = 0; i < PRIVACY_COUNT_CAP + 5; i++) {
        await ctx.db.insert('termsReadings', {
          clerkUserId: `user_${i}`,
          termsVersion: 'v1',
          openedAt: T0 - READING_TTL_MS - DAY,
          surface: 'web',
        });
      }
    });
    const head = await as.query(api.machineryPrivacy.head, { now: T0 });
    expect(head.consent.readingsDue).toEqual({ n: PRIVACY_COUNT_CAP, capped: true });
  });

  test('the heavy kinds’ cap is the smaller one', () => {
    const caps = Object.fromEntries(PRIVACY_KINDS.map((k) => [k.kind, k.cap]));
    expect(caps).toEqual({
      report: PRIVACY_HEAVY_CAP,
      post: PRIVACY_HEAVY_CAP,
      comment: PRIVACY_COUNT_CAP,
      hazard: PRIVACY_HEAVY_CAP,
      contentFlag: PRIVACY_COUNT_CAP,
      waterBodyRequest: PRIVACY_HEAVY_CAP,
      accessAlert: PRIVACY_COUNT_CAP,
    });
  });
});

describe('the counts sum (property)', () => {
  test('a total is the sum of its parts, capped exactly when one of them is', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ read: fc.nat(150), cap: fc.integer({ min: 1, max: 120 }) }), {
          maxLength: 7,
        }),
        (parts) => {
          const counts = parts.map((p) => cappedOf(p.read, p.cap));
          const total = sumCapped(counts);
          expect(total.n).toBe(counts.reduce((n, c) => n + c.n, 0));
          expect(total.capped).toBe(parts.some((p) => p.read > p.cap));
          // Never above what was read, and never a capped count above its cap.
          for (const [i, c] of counts.entries()) {
            expect(c.n).toBeLessThanOrEqual(Math.min(parts[i]?.read ?? 0, parts[i]?.cap ?? 0));
          }
        },
      ),
    );
  });

  test('on the server: the head’s totals are the kinds’ sums, waiting and due split at now', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: -48, max: 48 }), { maxLength: 12 }),
        fc.array(fc.integer({ min: -48, max: 48 }), { maxLength: 12 }),
        async (flagHours, alertHours) => {
          const t = harness();
          const as = await admin(t);
          await seedFlags(
            t,
            flagHours.map((h) => (h === 0 ? undefined : T0 + h * HOUR)),
          );
          await seedAlerts(
            t,
            alertHours.filter((h) => h !== 0).map((h) => T0 + h * HOUR),
          );
          const head = await as.query(api.machineryPrivacy.head, { now: T0 });
          const sum = (key: 'waiting' | 'due') => head.kinds.reduce((n, k) => n + k[key].n, 0);
          expect(head.waiting.n).toBe(sum('waiting'));
          expect(head.due.n).toBe(sum('due'));
          const clocks = [...flagHours, ...alertHours].filter((h) => h !== 0);
          expect(head.waiting.n).toBe(clocks.filter((h) => h > 0).length);
          expect(head.due.n).toBe(clocks.filter((h) => h < 0).length);
          const future = clocks.filter((h) => h > 0);
          expect(head.firstDueAt).toBe(
            future.length === 0 ? null : T0 + Math.min(...future) * HOUR,
          );
        },
      ),
      { numRuns: 15 },
    );
  });
});

describe('held back (Ma284)', () => {
  /** The held-back rows' backfill, run to its end as after the deploy. */
  async function backfilled(t: T) {
    await t.mutation(internal.erasureHolds.backfill, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  }
  const heldOf = (head: { kinds: { kind: string; held: unknown }[] }) =>
    Object.fromEntries(head.kinds.map((k) => [k.kind, k.held]));
  const none = { n: 0, capped: false };

  test('not counted until the backfill has run to its end: null, never a number short of the truth', async () => {
    const t = harness();
    const as = await admin(t);
    // A row the live writer made after the deploy, before the backfill ran.
    await t.run((ctx) => ctx.db.insert('erasureHolds', { targetType: 'comment', targetId: 'c1' }));
    let head = await as.query(api.machineryPrivacy.head, { now: T0 });
    expect(head.held).toBeNull();
    expect(head.kinds.every((k) => k.held === null)).toBe(true);
    // A run under way (its first pass, the rest still scheduled) is not an end.
    await t.mutation(internal.erasureHolds.backfill, { pageSize: 1 });
    head = await as.query(api.machineryPrivacy.head, { now: T0 });
    expect(head.held).toBeNull();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    head = await as.query(api.machineryPrivacy.head, { now: T0 });
    expect(head.held).toEqual({ n: 1, capped: false });
    expect(heldOf(head)).toEqual({
      report: none,
      post: none,
      comment: { n: 1, capped: false },
      hazard: none,
      // Nothing holds a flag or a request: none, read or not.
      contentFlag: none,
      waterBodyRequest: none,
      accessAlert: none,
    });
  });

  test('each kind its own items a decision or a flag holds; a Post waiting on its Reports is not one', async () => {
    const t = harness();
    const as = await admin(t);
    await seedProfile(t, 'author');
    await seedProfile(t, 'other');
    await seedProfile(t, 'mod', 'moderator');
    const author = t.withIdentity({ subject: 'author' });
    const other = t.withIdentity({ subject: 'other' });
    const mod = t.withIdentity({ subject: 'mod' });
    const authorId = (
      await t.run((ctx) =>
        ctx.db
          .query('profiles')
          .filter((q) => q.eq(q.field('clerkUserId'), 'author'))
          .first(),
      )
    )?._id as Id<'profiles'>;
    const body = await seedBody(t);
    const { postId, reportIds, hazardId } = await t.run(async (ctx) => {
      const ids: Id<'reports'>[] = [];
      for (let i = 0; i < 2; i++) {
        ids.push(
          await ctx.db.insert('reports', {
            authorId,
            waterBodyId: body,
            point: { lat: 0.4, lng: 0.8 },
            skateEndTime: T0 - DAY,
            reportTime: T0 - DAY,
            source: 'native' as const,
            iceTypes: [{ type: 'black_ice' as const }],
            surfaceTags: [],
            photoIds: [],
            moderationStatus: 'visible' as const,
            hazardIdsCreated: [],
            createdAt: T0 - DAY,
            updatedAt: T0 - DAY,
          }),
        );
      }
      const postId = await ctx.db.insert('posts', {
        authorId,
        reportIds: ids,
        photoIds: [],
        title: 'Morey',
        body: 'early',
        latestSkateEndTime: T0 - DAY,
        moderationStatus: 'visible',
        createdAt: T0 - DAY,
        updatedAt: T0 - DAY,
      });
      for (const id of ids) await ctx.db.patch(id, { postId });
      const hazardId = await ctx.db.insert('hazards', {
        waterBodyId: body,
        type: 'pressure_ridge' as const,
        geometryKind: 'point_radius' as const,
        geometry: { type: 'Point' as const, coordinates: [0.5, 0.5] },
        radiusMeters: 30,
        bbox: { minLat: 0.4, minLng: 0.4, maxLat: 0.6, maxLng: 0.6 },
        createdByUserId: authorId,
        photoIds: [],
        status: 'active' as const,
        moderationStatus: 'visible' as const,
        firstReportedAt: T0 - DAY,
        lastConfirmedAt: T0 - DAY,
        confirmCount: 0,
        goneCount: 0,
        createdAt: T0 - DAY,
      });
      return { postId, reportIds: ids, hazardId };
    });
    await backfilled(t);
    const commentId = await author.mutation(api.comments.create, {
      reportId: reportIds[0] as Id<'reports'>,
      body: 'rude',
    });
    // A decision on the Post holds both its Reports once their author deletes it; the Post waits.
    await mod.mutation(api.moderation.setModerationStatus, {
      targetType: 'post',
      targetId: postId,
      status: 'hidden',
      reason: 'off topic',
    });
    await author.mutation(api.posts.remove, { postId });
    // A comment deleted under an open flag.
    const flagId = await other.mutation(api.contentFlags.flag, {
      targetType: 'comment',
      targetId: commentId,
      reason: 'harassment',
    });
    await author.mutation(api.comments.remove, { commentId });
    // A hazard withdrawn with nothing holding it: waiting, not held.
    await author.mutation(api.hazardWithdrawal.withdraw, { hazardId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    let head = await as.query(api.machineryPrivacy.head, { now: T0 });
    expect(heldOf(head)).toMatchObject({
      report: { n: 2, capped: false },
      post: none,
      comment: { n: 1, capped: false },
      hazard: none,
    });
    expect(head.held).toEqual({ n: 3, capped: false });
    expect(head.kinds.find((k) => k.kind === 'hazard')?.waiting).toEqual({ n: 1, capped: false });
    // The flag dismissed: the comment's 30 days run again, and it is no longer held back.
    await mod.mutation(api.moderation.resolveFlag, {
      flagId,
      resolution: 'dismissed',
      reason: 'not harassment',
    });
    head = await as.query(api.machineryPrivacy.head, { now: T0 });
    expect(head.held).toEqual({ n: 2, capped: false });
    // Counts and kinds only.
    for (const name of ['author', 'other', 'Person'])
      expect(JSON.stringify(head)).not.toContain(name);
  });

  test('a kind past its cap is a floor, and so is the total', async () => {
    const t = harness();
    const as = await admin(t);
    await backfilled(t);
    await t.run(async (ctx) => {
      for (let i = 0; i <= PRIVACY_COUNT_CAP; i++) {
        await ctx.db.insert('erasureHolds', { targetType: 'report', targetId: `r${i}` });
      }
      await ctx.db.insert('erasureHolds', { targetType: 'hazard', targetId: 'h' });
    });
    const head = await as.query(api.machineryPrivacy.head, { now: T0 });
    expect(heldOf(head)).toMatchObject({
      report: { n: PRIVACY_COUNT_CAP, capped: true },
      hazard: { n: 1, capped: false },
    });
    expect(head.held).toEqual({ n: PRIVACY_COUNT_CAP + 1, capped: true });
  });
});

describe('settlements', () => {
  test('moving then parked, oldest owed first, each with its step, photos, tries and since', async () => {
    const t = harness();
    const as = await admin(t);
    const a = await seedProfile(t, 'uploader-a');
    const b = await seedProfile(t, 'uploader-b');
    const c = await seedProfile(t, 'uploader-c');
    const photo = async (uploaderId: Id<'profiles'>) =>
      t.run(async (ctx) =>
        ctx.db.insert('photos', {
          moderationStatus: 'visible' as const,
          storageId: await ctx.storage.store(new Blob(['f'])),
          thumbStorageId: await ctx.storage.store(new Blob(['t'])),
          uploaderId,
          placeOnMap: false,
          createdAt: T0 - 40 * DAY,
        }),
      );
    const p1 = await photo(a);
    const p2 = await photo(a);
    await t.run((ctx) =>
      ctx.db.insert('photoSettlementQueue', {
        uploaderId: c,
        queuedAt: T0 - 5 * HOUR,
        phase: 'hazards',
        photoIds: [],
        attempts: 3,
        lastErrorClass: 'OverBudget',
        parkedAt: T0 - 2 * DAY,
      }),
    );
    vi.setSystemTime(T0 + 1_000);
    await t.run((ctx) =>
      ctx.db.insert('photoSettlementQueue', {
        uploaderId: a,
        queuedAt: T0 - HOUR,
        phase: 'reports',
        photoIds: [p1, p2],
        attempts: 1,
      }),
    );
    vi.setSystemTime(T0 + 2_000);
    await t.run((ctx) =>
      ctx.db.insert('photoSettlementQueue', {
        uploaderId: b,
        queuedAt: T0 - 3 * HOUR,
        phase: 'take',
      }),
    );
    const view = await as.query(api.machineryPrivacy.settlements, { now: T0 + 2_000 });
    expect(view.moving).toEqual({ n: 2, capped: false });
    expect(view.parked).toEqual({ n: 1, capped: false });
    expect(view.owed.map((o) => [o.uploaderId, o.phase, o.photos, o.attempts, o.parkedAt])).toEqual(
      [
        [a, 'reports', 2, 1, null],
        // In `take` its debts aren't read yet: how many photos is unknown, never 0.
        [b, 'take', null, 0, null],
        [c, 'hazards', 0, 3, T0 - 2 * DAY],
      ],
    );
    expect(view.owed.every((o) => o.maxAttempts === 3)).toBe(true);
    // An id, never a name.
    expect(JSON.stringify(view)).not.toContain('Person');
  });

  test('in `clear`, done with its photos: how many is unknown, never 0', async () => {
    const t = harness();
    const as = await admin(t);
    const d = await seedProfile(t, 'uploader-d');
    await t.run((ctx) =>
      ctx.db.insert('photoSettlementQueue', {
        uploaderId: d,
        queuedAt: T0 - HOUR,
        phase: 'clear',
        photoIds: [],
        attempts: 3,
        parkedAt: T0 - DAY,
      }),
    );
    const view = await as.query(api.machineryPrivacy.settlements, { now: T0 });
    expect(view.owed.map((o) => [o.phase, o.photos])).toEqual([['clear', null]]);
  });

  test('capped past the listed number', async () => {
    const t = harness();
    const as = await admin(t);
    for (let i = 0; i <= PRIVACY_OWED_LISTED; i++) {
      const id = await seedProfile(t, `owed-${i}`);
      await t.run((ctx) =>
        ctx.db.insert('photoSettlementQueue', { uploaderId: id, queuedAt: T0 - i, phase: 'take' }),
      );
    }
    const view = await as.query(api.machineryPrivacy.settlements, { now: T0 });
    expect(view.moving).toEqual({ n: PRIVACY_OWED_LISTED, capped: true });
    expect(view.owed).toHaveLength(PRIVACY_OWED_LISTED);
  });
});
