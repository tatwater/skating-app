/**
 * **The held-back rows' backfill** (Ma284): it gives a row to every item a hold had already stopped
 * before the rows existed, and to nothing else; it never writes an item, so no clock moves; it runs
 * kind by kind a page at a time, the heaviest rows included, inside one transaction's limits; a
 * second run writes nothing; an old run's pass does nothing once a newer run starts; and it says
 * `done` only at the end of the last kind.
 */
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { heldRowDrift } from '../test/heldRows';
import { internal } from './_generated/api';
import { PAGE_BYTES, PASS_WORST } from './erasureHolds';
import { NOTIFICATION_PREF_DEFAULTS } from './lib/enums';
import { DOC_MAX, TX_BUDGET } from './lib/readBudget';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest({ schema, modules, transactionLimits: true });
type T = ReturnType<typeof harness>;

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2027, 0, 14, 12);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => vi.useRealTimers());

/**
 * Items as they stood before the rows existed: withdrawn, their clocks as the writer left them, and
 * the holds on them — written directly, as the deploy finds them.
 */
async function seedBefore(t: T, { notes = '' }: { notes?: string } = {}) {
  return t.run(async (ctx) => {
    const author = await ctx.db.insert('profiles', {
      clerkUserId: 'author',
      displayName: 'Author Person',
      username: 'author',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIFICATION_PREF_DEFAULTS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: T0 - 400 * DAY,
    });
    const body = await ctx.db.insert('waterBodies', {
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
    });
    const report = (fields: Record<string, unknown>) =>
      ctx.db.insert('reports', {
        authorId: author,
        waterBodyId: body,
        point: { lat: 0.4, lng: 0.8 },
        skateEndTime: T0 - 9 * DAY,
        reportTime: T0 - 9 * DAY,
        source: 'native' as const,
        iceTypes: [{ type: 'black_ice' as const }],
        surfaceTags: [],
        photoIds: [],
        notes,
        moderationStatus: 'removed' as const,
        hazardIdsCreated: [],
        createdAt: T0 - 9 * DAY,
        updatedAt: T0 - 9 * DAY,
        ...fields,
      });
    const flagOn = (targetType: 'report' | 'comment' | 'hazard', targetId: string) =>
      ctx.db.insert('contentFlags', {
        flaggerId: author,
        targetType,
        targetId,
        reason: 'spam',
        status: 'open',
        origin: 'user',
        createdAt: T0 - 8 * DAY,
      });
    const withdrawn = { authorDeletedAt: T0 - 8 * DAY };
    // Held: withdrawn, its clock stopped, an open flag on it.
    const held = await report(withdrawn);
    await flagOn('report', held);
    // Running: withdrawn, on the clock, nothing holding it.
    const running = await report({ ...withdrawn, eraseAt: T0 + 22 * DAY });
    // Parked after failures, a flag on it too: parked, not held back.
    const parked = await report({ ...withdrawn, eraseParkedAt: T0 - DAY, eraseAttempts: 3 });
    await flagOn('report', parked);
    // Never withdrawn, a flag on it: nothing to hold back.
    const live = await report({ moderationStatus: 'visible' as const });
    await flagOn('report', live);
    // A clock left stopped with nothing holding it any more: the clock is the writer's to fix, and
    // this backfill only follows it — no row, and no clock written.
    const stale = await report(withdrawn);
    // A Post its author deleted, waiting on a Report of its own: the Post has no row.
    const member = await report(withdrawn);
    await flagOn('report', member);
    const post = await ctx.db.insert('posts', {
      authorId: author,
      reportIds: [member],
      photoIds: [],
      title: 'Morey',
      body: 'early',
      latestSkateEndTime: T0 - 9 * DAY,
      moderationStatus: 'removed',
      authorDeletedAt: T0 - 8 * DAY,
      createdAt: T0 - 9 * DAY,
      updatedAt: T0 - 9 * DAY,
    });
    await ctx.db.patch(member, { postId: post });
    // A comment under a standing decision.
    const comment = await ctx.db.insert('comments', {
      reportId: running,
      authorId: author,
      body: 'rude',
      source: 'native' as const,
      moderationStatus: 'hidden' as const,
      authorDeletedAt: T0 - 8 * DAY,
      createdAt: T0 - 9 * DAY,
    });
    const actionId = await ctx.db.insert('moderationActions', {
      actorId: author,
      action: 'hide',
      targetType: 'comment',
      targetId: comment,
      reason: 'rude',
      createdAt: T0 - 7 * DAY,
    });
    await ctx.db.insert('contentVerdicts', {
      targetType: 'comment',
      targetId: comment,
      subjectUserId: author,
      actionId,
      kind: 'hidden',
      at: T0 - 7 * DAY,
      standing: true,
      superseded: false,
    });
    return { held, running, parked, live, stale, member, post, comment };
  });
}

const allItems = (t: T) =>
  t.run(async (ctx) => ({
    reports: await ctx.db.query('reports').collect(),
    posts: await ctx.db.query('posts').collect(),
    comments: await ctx.db.query('comments').collect(),
  }));
const heldRows = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.query('erasureHolds').collect())
      .map((r) => `${r.targetType} ${r.targetId}`)
      .sort(),
  );

describe('the backfill', () => {
  test('a row for each item a hold had stopped, none for anything else, and no item written', async () => {
    const t = harness();
    const ids = await seedBefore(t);
    const before = await allItems(t);
    await t.mutation(internal.erasureHolds.backfill, { pageSize: 1 });
    await t.finishAllScheduledFunctions(vi.runAllTimers, 1_000);
    expect(await heldRows(t)).toEqual(
      [`comment ${ids.comment}`, `report ${ids.held}`, `report ${ids.member}`].sort(),
    );
    // Never a clock, nor anything else of an item.
    expect(await allItems(t)).toEqual(before);
    const status = await t.query(internal.erasureHolds.status, {});
    expect(status).toMatchObject({ run: 1, done: true, running: false, set: 3 });
    // Six reports, a Post and a comment, a page each.
    expect(status.looked).toBe(8);
    // And the rows now say what the clocks say.
    expect(await heldRowDrift(t)).toEqual([]);
  });

  test('a second run writes nothing, and leaves it done', async () => {
    const t = harness();
    await seedBefore(t);
    await t.mutation(internal.erasureHolds.backfill, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const rows = await heldRows(t);
    await t.mutation(internal.erasureHolds.backfill, {});
    // Done stays true while the second run walks: the live writer kept every row since the deploy.
    expect((await t.query(internal.erasureHolds.status, {})).done).toBe(true);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await heldRows(t)).toEqual(rows);
    expect(await t.query(internal.erasureHolds.status, {})).toMatchObject({
      run: 2,
      done: true,
      set: 0,
    });
  });

  test('a pass of an older run does nothing once a newer run has started', async () => {
    const t = harness();
    await seedBefore(t);
    await t.mutation(internal.erasureHolds.backfill, { pageSize: 1 });
    await t.mutation(internal.erasureHolds.backfill, { pageSize: 1 });
    const stale = await t.mutation(internal.erasureHolds.backfill, { run: 1, pageSize: 1 });
    expect(stale).toEqual({ run: 1, looked: 0, set: 0, more: false });
    await t.finishAllScheduledFunctions(vi.runAllTimers, 1_000);
    expect(await t.query(internal.erasureHolds.status, {})).toMatchObject({ run: 2, done: true });
    expect(await heldRows(t)).toHaveLength(3);
    // And a pass of a finished run.
    expect(await t.mutation(internal.erasureHolds.backfill, { run: 2 })).toMatchObject({
      looked: 0,
      more: false,
    });
  });

  test('on an empty database it ends at once, done', async () => {
    const t = harness();
    expect(await t.query(internal.erasureHolds.status, {})).toMatchObject({
      run: null,
      done: false,
    });
    await t.mutation(internal.erasureHolds.backfill, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.query(internal.erasureHolds.status, {})).toMatchObject({ done: true, set: 0 });
  });

  test('rows as heavy as a document may be: a page stops at its byte cap, every pass inside the limits', async () => {
    const t = harness();
    // Each report near 0.9 MiB: the page's byte cap stops it after a few, and the harness holds every
    // pass to Convex's own read limits.
    const ids = await seedBefore(t, { notes: 'n'.repeat(900 * 1024) });
    await t.mutation(internal.erasureHolds.backfill, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers, 1_000);
    expect(await heldRows(t)).toEqual(
      [`comment ${ids.comment}`, `report ${ids.held}`, `report ${ids.member}`].sort(),
    );
  }, 60_000);

  test('one pass at its worst is under the transaction budget', () => {
    expect(PASS_WORST).toBeLessThanOrEqual(TX_BUDGET);
    expect(PAGE_BYTES + DOC_MAX).toBeLessThan(PASS_WORST);
  });
});
