/**
 * Where an item on the record opens (Pe25, board 8.10): `contentRecord.item`'s `opens` — the body
 * (the survivor of a merge, naming the body it was on; an erased item's from its erasure row), the
 * Reports an item opens through, an alert's put-in or lot, and its open flags, counted to a cap with
 * one flag the Inbox resolves to the item — each link only for a viewer who may open its page — and
 * a person's sheet reading only that person's items. Run under Convex's real transaction limits.
 */
import type { Capability } from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { OPEN_FLAGS_ON_ITEM } from './contentRecord';
import { queueLibraryRefresh, rebuildBodyLibrary } from './lib/bodyLibrary';
import { markReady, refreshPersonRow } from './lib/peopleRows';
import schema from './schema';

/**
 * Every role that reads content today also opens Body and the Inbox, so a test raises one
 * capability's role past the moderator's to prove the server asks for it (as `landmarkCreateGates`).
 */
const hooks = vi.hoisted(() => ({ raised: new Set<string>() }));
vi.mock('@skating/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@skating/core')>();
  return {
    ...core,
    CAPABILITIES: new Proxy(core.CAPABILITIES, {
      get(target, key, receiver) {
        const rule = Reflect.get(target, key, receiver);
        return typeof key === 'string' && hooks.raised.has(key) ? { ...rule, role: 'admin' } : rule;
      },
    }),
    // A field's gate (`hasCapability`) asks `can`, which reads the table core holds, not this one.
    can: (...[role, capability, grants]: Parameters<typeof core.can>) =>
      core.can(role, capability, grants) &&
      (!hooks.raised.has(capability) || (role !== undefined && core.roleMeets(role, 'admin'))),
  };
});
const raise = (capability: Capability) => hooks.raised.add(capability);

const modules = import.meta.glob('./**/*.*s');
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 14, 12);
type T = ReturnType<typeof convexTest>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  hooks.raised.clear();
});
afterEach(() => {
  vi.useRealTimers();
  hooks.raised.clear();
});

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

async function person(t: T, subject: string, over: Partial<Doc<'profiles'>> = {}) {
  const id = await t.run(async (ctx) => {
    const id = await ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject[0]?.toUpperCase()}${subject.slice(1)}`,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'member' as const,
      status: 'active' as const,
      createdAt: T0 - 400 * DAY,
      ...over,
    });
    await refreshPersonRow(ctx, id);
    return id;
  });
  return { id, as: t.withIdentity({ subject }) };
}

const SQUARE = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [0, 0],
      [0, 1],
      [1, 1],
      [0, 0],
    ],
  ],
};

async function setup() {
  const t = convexTest({ schema, modules, transactionLimits: true });
  await t.run(async (ctx) => {
    for (const b of ['rows', 'flagSubjects', 'undoChains', 'verdicts', 'withdrawals'] as const) {
      await markReady(ctx, b);
    }
  });
  /** A body; listed in the library unless it was merged into another. */
  const body = (name: string, over: Partial<Doc<'waterBodies'>> = {}) =>
    t.run(async (ctx) => {
      const id = await ctx.db.insert('waterBodies', {
        name,
        searchText: name,
        type: 'lakePond' as const,
        source: 'osm' as const,
        polygon: SQUARE,
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        centroid: { lat: 0.5, lng: 0.5 },
        dedupStatus: 'clean' as const,
        createdAt: T0,
        ...over,
      });
      if (over.mergedIntoId === undefined) await rebuildBodyLibrary(ctx, id);
      return id;
    });
  const bodyId = await body('Mascoma Lake');
  const rob = await person(t, 'rob');
  const luc = await person(t, 'luc');
  const kate = await person(t, 'kate');
  const matt = await person(t, 'matt', { role: 'moderator' });
  const report = (
    authorId: Id<'profiles'> = rob.id,
    over: Partial<Doc<'reports'>> = {},
  ): Promise<Id<'reports'>> =>
    t.run((ctx) =>
      ctx.db.insert('reports', {
        authorId,
        waterBodyId: bodyId,
        point: { lat: 0.5, lng: 0.5 },
        skateEndTime: Date.now(),
        reportTime: Date.now(),
        source: 'native' as const,
        iceTypes: [{ type: 'black_ice' as const }],
        surfaceTags: [],
        photoIds: [],
        moderationStatus: 'visible' as const,
        hazardIdsCreated: [],
        notes: 'Thin at the inlet',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        ...over,
      }),
    );
  const hazard = (waterBodyId: Id<'waterBodies'> = bodyId) =>
    t.run((ctx) =>
      ctx.db.insert('hazards', {
        waterBodyId,
        type: 'pressure_ridge' as const,
        geometryKind: 'point_radius' as const,
        geometry: { type: 'Point' as const, coordinates: [0.5, 0.5] },
        radiusMeters: 30,
        bbox: { minLat: 0.4, minLng: 0.4, maxLat: 0.6, maxLng: 0.6 },
        createdByUserId: rob.id,
        description: 'north bay ridge',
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
  const alert = (
    waterBodyId: Id<'waterBodies'>,
    at: { putInId: Id<'putIns'> } | { parkingAreaId: Id<'parkingAreas'> } | null,
  ) =>
    t.run((ctx) =>
      ctx.db.insert('accessAlerts', {
        targetType:
          at !== null && 'parkingAreaId' in at ? ('parking_area' as const) : ('put_in' as const),
        ...(at ?? {}),
        waterBodyId,
        reason: 'not_plowed' as const,
        kind: 'blocker' as const,
        createdByUserId: rob.id,
        createdAt: Date.now(),
        season: 2026,
        expiresAt: Date.now() + 30 * DAY,
        status: 'active' as const,
        confirmCount: 0,
        denyCount: 0,
      } as never),
    ) as Promise<Id<'accessAlerts'>>;
  const flag = (
    targetType: 'report' | 'post' | 'comment' | 'hazard' | 'accessAlert',
    targetId: string,
    status: 'open' | 'dismissed' = 'open',
    flaggerId: Id<'profiles'> = kate.id,
  ) =>
    t.run((ctx) =>
      ctx.db.insert('contentFlags', {
        flaggerId,
        targetType,
        targetId,
        reason: 'spam',
        status,
        origin: 'user',
        createdAt: Date.now(),
      } as never),
    ) as Promise<Id<'contentFlags'>>;
  const set = (
    targetType: 'report' | 'post' | 'comment' | 'hazard',
    targetId: string,
    status: 'visible' | 'hidden' | 'removed',
  ) =>
    matt.as.mutation(api.moderation.setModerationStatus, {
      targetType,
      targetId,
      status,
      ...(status === 'visible' ? {} : { reason: `${status} it` }),
    });
  const item = (
    targetType: 'report' | 'post' | 'comment' | 'hazard' | 'accessAlert',
    targetId: string,
    subjectUserId?: Id<'profiles'>,
  ) =>
    matt.as.query(api.contentRecord.item, {
      targetType,
      targetId,
      ...(subjectUserId !== undefined ? { subjectUserId } : {}),
    });
  return { t, body, bodyId, rob, luc, kate, matt, report, hazard, alert, flag, set, item };
}

describe('where each kind opens', () => {
  test('a Report: its lake, no Reports beside itself, nothing flagged', async () => {
    const { bodyId, report, set, item } = await setup();
    const r = await report();
    await set('report', r, 'hidden');
    const pane = await item('report', r);
    expect(pane?.opens).toEqual({
      body: { id: bodyId, name: 'Mascoma Lake', mergedFrom: null },
      reports: [],
      alertAt: null,
      flags: { count: 0, capped: false, flagId: null },
    });
  });

  test('a Post: each of its Reports in its order, standing or not', async () => {
    const { t, bodyId, rob, report, set, item } = await setup();
    const first = await report(rob.id, { skateEndTime: T0 - 2 * DAY });
    const second = await report(rob.id, { skateEndTime: T0 - DAY });
    const postId = await t.run((ctx) =>
      ctx.db.insert('posts', {
        authorId: rob.id,
        reportIds: [first, second],
        photoIds: [],
        title: 'Opening weekend on Mascoma',
        latestSkateEndTime: T0 - DAY,
        moderationStatus: 'visible' as const,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );
    for (const id of [first, second]) await t.run((ctx) => ctx.db.patch(id, { postId }));
    await set('post', postId, 'hidden');
    const hidden = await item('post', postId);
    expect(hidden?.opens.body).toEqual({ id: bodyId, name: 'Mascoma Lake', mergedFrom: null });
    expect(hidden?.opens.reports).toEqual([
      { id: first, at: T0 - 2 * DAY, status: 'hidden', waterBodyName: 'Mascoma Lake' },
      { id: second, at: T0 - DAY, status: 'hidden', waterBodyName: 'Mascoma Lake' },
    ]);
    // Restored: nothing stands, so the restore's plan reads nothing — the links still do.
    await set('post', postId, 'visible');
    const restored = await item('post', postId);
    expect(restored?.opens.reports.map((r) => [r.id, r.status])).toEqual([
      [first, 'visible'],
      [second, 'visible'],
    ]);
  });

  test('a comment: the Report it was written on, and that Report’s author', async () => {
    const { bodyId, rob, luc, report, set, item } = await setup();
    const on = await report(luc.id, { skateEndTime: T0 - 3 * DAY });
    const c = await rob.as.mutation(api.comments.create, { reportId: on, body: 'Hostile.' });
    await set('comment', c, 'hidden');
    const pane = await item('comment', c);
    expect(pane?.reportAuthor?.userId).toBe(luc.id);
    expect(pane?.opens).toMatchObject({
      body: { id: bodyId, name: 'Mascoma Lake', mergedFrom: null },
      reports: [{ id: on, at: T0 - 3 * DAY, status: 'visible', waterBodyName: 'Mascoma Lake' }],
    });
  });

  test('a hazard: its lake; its season is its first report, already in its words', async () => {
    const { t, bodyId, hazard, set, item } = await setup();
    const h = await hazard();
    const first = await t.run(async (ctx) => (await ctx.db.get(h))?.firstReportedAt);
    await set('hazard', h, 'removed');
    const pane = await item('hazard', h);
    expect(pane?.opens).toMatchObject({ body: { id: bodyId }, reports: [], alertAt: null });
    expect(pane?.content?.at).toBe(first);
  });

  test('an access alert: its lake, at its put-in (named or not) or its lot', async () => {
    const { t, bodyId, alert, item } = await setup();
    const putIn = (name?: string) =>
      t.run((ctx) =>
        ctx.db.insert('putIns', {
          waterBodyId: bodyId,
          coord: { lat: 0.5, lng: 0.5 },
          source: 'osm' as const,
          status: 'visible' as const,
          createdAt: Date.now(),
          ...(name !== undefined ? { name } : {}),
        }),
      );
    const named = await putIn('North launch');
    const unnamed = await putIn();
    const lot = await t.run((ctx) =>
      ctx.db.insert('parkingAreas', {
        coord: { lat: 0.5, lng: 0.5 },
        source: 'osm' as const,
        status: 'visible' as const,
        amenities: [],
        name: 'Town lot',
        createdAt: Date.now(),
      } as never),
    );
    const a1 = await alert(bodyId, { putInId: named });
    const a2 = await alert(bodyId, { putInId: unnamed });
    const a3 = await alert(bodyId, { parkingAreaId: lot as Id<'parkingAreas'> });
    const a4 = await alert(bodyId, null);
    expect((await item('accessAlert', a1))?.opens).toMatchObject({
      body: { id: bodyId, name: 'Mascoma Lake' },
      reports: [],
      alertAt: { kind: 'putIn', id: named, name: 'North launch' },
    });
    expect((await item('accessAlert', a2))?.opens.alertAt).toEqual({
      kind: 'putIn',
      id: unnamed,
      name: null,
    });
    expect((await item('accessAlert', a3))?.opens.alertAt).toEqual({
      kind: 'lot',
      id: lot,
      name: 'Town lot',
    });
    expect((await item('accessAlert', a4))?.opens.alertAt).toBeNull();
  });
});

describe('when something is gone', () => {
  test('a merged body opens on the body that survived it, naming the one it was on', async () => {
    const { body, alert, item } = await setup();
    const survivor = await body('Mascoma Lake (survivor)');
    const middle = await body('Mascoma Basin', { mergedIntoId: survivor, dedupStatus: 'merged' });
    const loser = await body('Mascoma Reservoir', { mergedIntoId: middle, dedupStatus: 'merged' });
    // An alert stays on the body it was posted to when that body is merged.
    const a = await alert(loser, null);
    expect((await item('accessAlert', a))?.opens.body).toEqual({
      id: survivor,
      name: 'Mascoma Lake (survivor)',
      mergedFrom: 'Mascoma Reservoir',
    });
  });

  test('a merge whose loser’s library row waits in the queue still opens on the survivor', async () => {
    const { t, body, alert, item } = await setup();
    const survivor = await body('Mascoma Lake (survivor)');
    const loser = await body('Mascoma Reservoir');
    const a = await alert(loser, null);
    // As a merge too big to refresh the loser inline leaves it (`refreshBodyLibrary`): tombstoned,
    // its library row still standing, and the body queued for the minute cron.
    await t.run(async (ctx) => {
      await ctx.db.patch(loser, { mergedIntoId: survivor, dedupStatus: 'merged' });
      await queueLibraryRefresh(ctx, [loser]);
    });
    const libraryRow = () =>
      t.run((ctx) =>
        ctx.db
          .query('bodyLibraryRows')
          .withIndex('by_body', (q) => q.eq('waterBodyId', loser).eq('scope', '*'))
          .first(),
      );
    expect(await libraryRow()).not.toBeNull();
    const merged = {
      id: survivor,
      name: 'Mascoma Lake (survivor)',
      mergedFrom: 'Mascoma Reservoir',
    };
    expect((await item('accessAlert', a))?.opens.body).toEqual(merged);
    // The queue drains: the loser leaves the library, and the item opens the same way.
    await t.mutation(internal.bodyLibrary.drainQueue, {});
    expect(await libraryRow()).toBeNull();
    expect((await item('accessAlert', a))?.opens.body).toEqual(merged);
  });

  test('a body not yet in the library is named from its own row; a dead-end chain stays put', async () => {
    const { t, body, alert, item } = await setup();
    const unlisted = await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        name: 'Crystal Lake',
        searchText: 'Crystal Lake',
        type: 'lakePond' as const,
        source: 'osm' as const,
        polygon: SQUARE,
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        centroid: { lat: 0.5, lng: 0.5 },
        dedupStatus: 'clean' as const,
        createdAt: T0,
      }),
    );
    const a = await alert(unlisted, null);
    expect((await item('accessAlert', a))?.opens.body).toEqual({
      id: unlisted,
      name: 'Crystal Lake',
      mergedFrom: null,
    });
    // Merged into a body since deleted: the chain dead-ends, so the body as stored — no guess.
    const gone = await body('Gone Pond');
    await t.run((ctx) => ctx.db.delete(gone));
    const orphan = await body('Orphan Pond', { mergedIntoId: gone, dedupStatus: 'merged' });
    const b = await alert(orphan, null);
    expect((await item('accessAlert', b))?.opens.body).toEqual({
      id: orphan,
      name: 'Orphan Pond',
      mergedFrom: null,
    });
    // A chain longer than the hops followed (a cycle written by mistake reads the same): stays put.
    let next = await body('End of the chain');
    for (let i = 0; i < 9; i++) {
      next = await body(`Link ${i}`, { mergedIntoId: next, dedupStatus: 'merged' });
    }
    const c = await alert(next, null);
    expect((await item('accessAlert', c))?.opens.body).toEqual({
      id: next,
      name: 'Link 8',
      mergedFrom: null,
    });
  });

  test('erased, its lake still opens from its erasure row; its words are gone', async () => {
    const { t, bodyId, rob, report, set, item } = await setup();
    const r = await report();
    await set('report', r, 'removed');
    await rob.as.mutation(api.reports.remove, { reportId: r });
    await matt_overturn(t, r);
    vi.advanceTimersByTime(31 * DAY);
    await t.mutation(internal.erasure.eraseDue, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await t.run((ctx) => ctx.db.get(r))).toBeNull();
    const erase = await t.run((ctx) =>
      ctx.db
        .query('moderationActions')
        .withIndex('by_target_action', (q) =>
          q.eq('targetType', 'report').eq('targetId', r).eq('action', 'erase'),
        )
        .first(),
    );
    // Only the body's id is kept — never anything the Report said.
    expect(erase?.metadata).toEqual({ waterBodyId: bodyId });
    const pane = await item('report', r);
    expect(pane).toMatchObject({ published: null, erasedAt: expect.any(Number) });
    expect(pane?.opens.body).toEqual({ id: bodyId, name: 'Mascoma Lake', mergedFrom: null });
  });

  test('an erasure row that kept no body (from before) opens no lake; a comment’s gone Report says so', async () => {
    const { t, rob, report, set, item } = await setup();
    const r = await report();
    await set('report', r, 'hidden');
    await t.run(async (ctx) => {
      await ctx.db.insert('moderationActions', {
        action: 'erase',
        targetType: 'report',
        targetId: r,
        reason: 'Erased 30 days after its author deleted it',
        createdAt: Date.now(),
      } as never);
      await ctx.db.delete(r);
    });
    expect((await item('report', r))?.opens.body).toBeNull();

    const on = await report();
    const c = await rob.as.mutation(api.comments.create, { reportId: on, body: 'Hm.' });
    await set('comment', c, 'hidden');
    await t.run((ctx) => ctx.db.delete(on));
    expect((await item('comment', c))?.opens).toMatchObject({
      body: null,
      reports: [{ id: on, at: null, status: 'gone', waterBodyName: null }],
    });
  });
});

describe('open flags', () => {
  test('counted on the item alone, decided ones left out, with one flag to open its Inbox item', async () => {
    const { report, flag, set, item, luc } = await setup();
    const r = await report();
    const other = await report();
    await set('report', r, 'hidden');
    const a = await flag('report', r);
    const b = await flag('report', r, 'open', luc.id);
    await flag('report', r, 'dismissed');
    await flag('report', other);
    const { flags } = (await item('report', r))?.opens ?? {};
    expect(flags).toMatchObject({ count: 2, capped: false });
    expect([a, b]).toContain(flags?.flagId);
  });

  test('past the cap the count is a floor', async () => {
    const { t, report, flag, set, item } = await setup();
    const r = await report();
    await set('report', r, 'hidden');
    const flaggers: Id<'profiles'>[] = [];
    for (let i = 0; i <= OPEN_FLAGS_ON_ITEM; i++) {
      flaggers.push((await person(t, `flagger${i}`)).id);
    }
    for (const f of flaggers) await flag('report', r, 'open', f);
    expect((await item('report', r))?.opens.flags).toMatchObject({
      count: OPEN_FLAGS_ON_ITEM,
      capped: true,
      flagId: expect.any(String),
    });
  });
});

describe('each link only for a viewer who may open its page', () => {
  test('without Body: the lake by name, no id, survivor or put-in; the flags still counted', async () => {
    const { t, body, bodyId, report, hazard, alert, flag, set, item } = await setup();
    raise('body.read');
    const r = await report();
    await set('report', r, 'hidden');
    await flag('report', r);
    expect((await item('report', r))?.opens).toEqual({
      body: { id: null, name: 'Mascoma Lake', mergedFrom: null },
      reports: [],
      alertAt: null,
      flags: { count: 1, capped: false, flagId: expect.any(String) },
    });
    const h = await hazard();
    await set('hazard', h, 'removed');
    expect((await item('hazard', h))?.opens.body).toEqual({
      id: null,
      name: 'Mascoma Lake',
      mergedFrom: null,
    });
    // An alert: no put-in named; a merged lake: neither the survivor nor what it was on.
    const putIn = await t.run((ctx) =>
      ctx.db.insert('putIns', {
        waterBodyId: bodyId,
        coord: { lat: 0.5, lng: 0.5 },
        source: 'osm' as const,
        status: 'visible' as const,
        name: 'North launch',
        createdAt: Date.now(),
      }),
    );
    const a = await alert(bodyId, { putInId: putIn });
    expect((await item('accessAlert', a))?.opens).toMatchObject({
      body: { id: null, name: 'Mascoma Lake', mergedFrom: null },
      alertAt: null,
    });
    const survivor = await body('Mascoma Lake (survivor)');
    const loser = await body('Mascoma Reservoir', {
      mergedIntoId: survivor,
      dedupStatus: 'merged',
    });
    const b = await alert(loser, null);
    expect((await item('accessAlert', b))?.opens.body).toEqual({
      id: null,
      name: null,
      mergedFrom: null,
    });
  });

  test('without Body, an erased item names no lake: the body its erasure row kept stays unsaid', async () => {
    const { t, bodyId, report, set, item } = await setup();
    raise('body.read');
    const r = await report();
    await set('report', r, 'hidden');
    await t.run(async (ctx) => {
      await ctx.db.insert('moderationActions', {
        action: 'erase',
        targetType: 'report',
        targetId: r,
        reason: 'Erased 30 days after its author deleted it',
        metadata: { waterBodyId: bodyId },
        createdAt: Date.now(),
      } as never);
      await ctx.db.delete(r);
    });
    expect((await item('report', r))?.opens.body).toBeNull();
  });

  test('without the Inbox: the open flags counted, and no flag to open', async () => {
    const { report, flag, set, item, luc } = await setup();
    raise('inbox.read');
    const r = await report();
    await set('report', r, 'hidden');
    await flag('report', r);
    await flag('report', r, 'open', luc.id);
    const pane = await item('report', r);
    expect(pane?.opens.flags).toEqual({ count: 2, capped: false, flagId: null });
    // Body is still theirs: its link stands.
    expect(pane?.opens.body?.id).toEqual(expect.any(String));
  });
});

describe('a person’s sheet reads only their own items', () => {
  test('another person’s item is no item to their sheet — no words, no levers, no links', async () => {
    const { rob, luc, report, set, item } = await setup();
    const robs = await report(rob.id);
    await set('report', robs, 'hidden');
    // Read for Rob's sheet: his. For Luc's (an address naming Rob's Report under Luc): nothing.
    expect(await item('report', robs, rob.id)).toMatchObject({ targetId: robs });
    expect(await item('report', robs, luc.id)).toBeNull();
    // Read with no sheet's person: the item as ever.
    expect(await item('report', robs)).toMatchObject({ targetId: robs });
  });

  test('each kind is its author’s or filer’s — a comment never its Report’s author’s', async () => {
    const { t, rob, luc, report, hazard, alert, bodyId, set, item } = await setup();
    const on = await report(luc.id);
    const c = await rob.as.mutation(api.comments.create, { reportId: on, body: 'Hostile.' });
    await set('comment', c, 'hidden');
    expect(await item('comment', c, rob.id)).not.toBeNull();
    expect(await item('comment', c, luc.id)).toBeNull();
    const h = await hazard();
    await set('hazard', h, 'removed');
    expect(await item('hazard', h, rob.id)).not.toBeNull();
    expect(await item('hazard', h, luc.id)).toBeNull();
    const a = await alert(bodyId, null);
    expect(await item('accessAlert', a, rob.id)).not.toBeNull();
    expect(await item('accessAlert', a, luc.id)).toBeNull();
    const postId = await t.run((ctx) =>
      ctx.db.insert('posts', {
        authorId: rob.id,
        reportIds: [],
        photoIds: [],
        title: 'Opening weekend',
        latestSkateEndTime: T0,
        moderationStatus: 'visible' as const,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );
    expect(await item('post', postId, rob.id)).not.toBeNull();
    expect(await item('post', postId, luc.id)).toBeNull();
  });

  test('an erased item is whose its decisions say it was', async () => {
    const { t, rob, luc, report, set, item } = await setup();
    const r = await report(rob.id);
    await set('report', r, 'hidden');
    await t.run((ctx) => ctx.db.delete(r));
    expect(await item('report', r, rob.id)).toMatchObject({ published: null });
    expect(await item('report', r, luc.id)).toBeNull();
  });
});

/** The overturn that leaves a withdrawn Report on the erasure clock. */
async function matt_overturn(t: T, reportId: Id<'reports'>) {
  await t.withIdentity({ subject: 'matt' }).mutation(api.moderation.overturnVerdict, {
    targetType: 'report',
    targetId: reportId,
    reason: 'Appeal upheld',
  });
}
