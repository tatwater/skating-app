/**
 * A body's History holds its hazards', patterns', Reports', Posts', comments', photos' and access
 * alerts' rows (Bo44): linked at the write — to the body the row recorded, or its target's — never
 * refreshing the library for them, and backfilled for the rows written before.
 */

import { seasonOf } from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { CONTENT_KINDS } from './auditLinks';
import { writeAudit } from './lib/audit';
import { bodiesOfTarget, refreshesTheBody } from './lib/bodyLibrary';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.now();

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
const square: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [-72.01, 43.99],
      [-71.99, 43.99],
      [-71.99, 44.01],
      [-72.01, 44.01],
      [-72.01, 43.99],
    ],
  ],
};
const POINT = { type: 'Point' as const, coordinates: [-72, 44] };
const BOX = { minLat: 43.999, minLng: -72.001, maxLat: 44.001, maxLng: -71.999 };

async function person(ctx: MutationCtx, key: string, role: 'moderator' | 'member') {
  return ctx.db.insert('profiles', {
    clerkUserId: key,
    displayName: key,
    username: key,
    dateOfBirth: Date.UTC(1990, 0, 1),
    driveTimePrefMinutes: 60,
    profileVisibility: 'public',
    notificationPrefs: NOTIF_PREFS,
    reputationPoints: 0,
    role,
    status: 'active',
    createdAt: NOW,
  });
}

const body = (ctx: MutationCtx, name: string) =>
  ctx.db.insert('waterBodies', {
    name,
    searchText: name,
    type: 'lakePond',
    source: 'osm',
    polygon: square,
    bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
    centroid: { lat: 44, lng: -72 },
    dedupStatus: 'clean',
    createdAt: NOW,
  });

const report = (ctx: MutationCtx, authorId: Id<'profiles'>, waterBodyId: Id<'waterBodies'>) =>
  ctx.db.insert('reports', {
    authorId,
    waterBodyId,
    point: { lat: 44, lng: -72 },
    skateEndTime: NOW,
    reportTime: NOW,
    source: 'native' as const,
    iceTypes: [],
    surfaceTags: [],
    photoIds: [],
    moderationStatus: 'visible' as const,
    hazardIdsCreated: [],
    createdAt: NOW,
    updatedAt: NOW,
  });

const hazard = (ctx: MutationCtx, authorId: Id<'profiles'>, waterBodyId: Id<'waterBodies'>) =>
  ctx.db.insert('hazards', {
    waterBodyId,
    type: 'pressure_ridge' as const,
    geometryKind: 'point_radius' as const,
    geometry: POINT,
    radiusMeters: 30,
    bbox: BOX,
    createdByUserId: authorId,
    photoIds: [],
    status: 'active' as const,
    moderationStatus: 'visible' as const,
    firstReportedAt: NOW,
    lastConfirmedAt: NOW,
    confirmCount: 0,
    goneCount: 0,
    createdAt: NOW,
  });

const photo = (ctx: MutationCtx, uploaderId: Id<'profiles'>, reportId?: Id<'reports'>) =>
  ctx.db.insert('photos', {
    moderationStatus: 'visible' as const,
    storageId: `full-${Math.random()}`,
    thumbStorageId: `thumb-${Math.random()}`,
    uploaderId,
    placeOnMap: false,
    ...(reportId !== undefined ? { reportId } : {}),
    createdAt: NOW,
  });

/** Two bodies, a moderator, a skater and one of everything the skater posted on them. */
async function seed(t: T) {
  return t.run(async (ctx) => {
    const mod = await person(ctx, 'content-mod', 'moderator');
    const skater = await person(ctx, 'content-skater', 'member');
    const a = await body(ctx, 'A');
    const b = await body(ctx, 'B');
    const ra = await report(ctx, skater, a);
    const rb = await report(ctx, skater, b);
    const post = await ctx.db.insert('posts', {
      authorId: skater,
      reportIds: [ra, rb],
      photoIds: [],
      latestSkateEndTime: NOW,
      moderationStatus: 'visible' as const,
      createdAt: NOW,
      updatedAt: NOW,
    });
    for (const r of [ra, rb]) await ctx.db.patch(r, { postId: post });
    const comment = await ctx.db.insert('comments', {
      reportId: rb,
      authorId: skater,
      body: 'Thanks',
      source: 'native' as const,
      moderationStatus: 'visible' as const,
      createdAt: NOW,
    });
    const pin = await hazard(ctx, skater, a);
    const pattern = await ctx.db.insert('hazardRecurrence', {
      waterBodyId: a,
      family: 'ridge' as const,
      geometryKind: 'point_radius' as const,
      geometry: POINT,
      radiusMeters: 30,
      bbox: BOX,
      memberHazardIds: [pin],
      representativeHazardId: pin,
      seasonsObserved: [2025, 2026],
      windowSeasons: 5,
      firstReportedDayOfSeasonP25: 180,
      firstReportedDayOfSeasonP75: 200,
      distinctAuthorCount: 1,
      priority: 1,
      publiclyVisible: false,
      computedAt: NOW,
      computedForSeason: 2026,
    });
    const putIn = await ctx.db.insert('putIns', {
      waterBodyId: b,
      coord: { lat: 44, lng: -72 },
      source: 'osm' as const,
      status: 'visible' as const,
      createdAt: NOW,
    });
    const alert = await ctx.db.insert('accessAlerts', {
      targetType: 'put_in',
      putInId: putIn,
      waterBodyId: b,
      reason: 'gate_locked',
      kind: 'blocker',
      createdByUserId: skater,
      createdAt: NOW,
      season: 2026,
      status: 'active',
      expiresAt: NOW + 86_400_000,
      confirmCount: 0,
      denyCount: 0,
    });
    const reportPhoto = await photo(ctx, skater, ra);
    const accessPhoto = await photo(ctx, skater);
    await ctx.db.insert('accessPhotos', {
      targetType: 'put_in',
      putInId: putIn,
      photoId: accessPhoto,
      uploaderId: skater,
      createdAt: NOW,
    });
    const hazardPhoto = await photo(ctx, skater);
    await ctx.db.patch(pin, { photoIds: [hazardPhoto] });
    return {
      mod,
      skater,
      a,
      b,
      ra,
      rb,
      post,
      comment,
      pin,
      pattern,
      putIn,
      alert,
      reportPhoto,
      accessPhoto,
      hazardPhoto,
    };
  });
}
type World = Awaited<ReturnType<typeof seed>>;

const linksOf = (t: T, actionId: Id<'moderationActions'>) =>
  t.run(async (ctx) =>
    (
      await ctx.db
        .query('auditBodyLinks')
        .withIndex('by_action', (q) => q.eq('actionId', actionId))
        .collect()
    )
      .map((l) => l.waterBodyId as string)
      .sort(),
  );

describe('which bodies a content row belongs to', () => {
  test('each kind resolves to its body, a Post to its members’, and none refreshes', async () => {
    const t = harness();
    const w = await seed(t);
    const resolve = (type: Parameters<typeof bodiesOfTarget>[1], id: string, metadata?: unknown) =>
      t.run(async (ctx) => (await bodiesOfTarget(ctx, type, id, 64, metadata)).bodies.sort());
    expect(await resolve('hazard', w.pin)).toEqual([w.a]);
    expect(await resolve('hazardRecurrence', w.pattern)).toEqual([w.a]);
    expect(await resolve('report', w.rb)).toEqual([w.b]);
    expect(await resolve('accessAlert', w.alert)).toEqual([w.b]);
    expect(await resolve('comment', w.comment)).toEqual([w.b]);
    expect(await resolve('photo', w.reportPhoto)).toEqual([w.a]);
    expect(await resolve('photo', w.accessPhoto)).toEqual([w.b]);
    expect(await resolve('post', w.post)).toEqual([w.a, w.b].sort());
    // A hazard's photo has no back-link to its pin: linked to nothing, never guessed.
    expect(await resolve('photo', w.hazardPhoto)).toEqual([]);
    // Ids of no row, and of the wrong table, resolve to none.
    expect(await resolve('report', 'nope')).toEqual([]);
    expect(await resolve('post', w.ra)).toEqual([]);
    for (const kind of CONTENT_KINDS) expect(refreshesTheBody(kind)).toBe(false);
    for (const kind of ['waterbody', 'putIn', 'parkingArea', 'contentFlag'] as const) {
      expect(refreshesTheBody(kind)).toBe(true);
    }
    // None of them is a change to the body's *Changed*.
    const { changes } = await t.run((ctx) => bodiesOfTarget(ctx, 'hazard', w.pin));
    expect(changes).toBe(false);
  });

  test('the body a row recorded comes first, and a gone target with none links nowhere', async () => {
    const t = harness();
    const w = await seed(t);
    const resolve = (type: Parameters<typeof bodiesOfTarget>[1], id: string, metadata?: unknown) =>
      t.run(async (ctx) => (await bodiesOfTarget(ctx, type, id, 64, metadata)).bodies);
    // The pin is on A now; a row that recorded B (written before a refile) stays B's.
    expect(await resolve('hazard', w.pin, { waterBodyId: w.b })).toEqual([w.b]);
    // An unmerge records its lake under `prev`.
    expect(await resolve('hazard', w.pin, { prev: { waterBodyId: w.b } })).toEqual([w.b]);
    // Something that isn't a body's id is passed over for the target as it stands.
    expect(await resolve('hazard', w.pin, { waterBodyId: w.pin })).toEqual([w.a]);
    expect(await resolve('hazard', w.pin, { waterBodyId: 42 })).toEqual([w.a]);
    expect(await resolve('hazard', w.pin, null)).toEqual([w.a]);
    // Erased: the erasure's recorded body, or none.
    await t.run((ctx) => ctx.db.delete(w.pin));
    expect(await resolve('hazard', w.pin, { waterBodyId: w.a })).toEqual([w.a]);
    expect(await resolve('hazard', w.pin)).toEqual([]);
    await t.run((ctx) => ctx.db.delete(w.comment));
    expect(await resolve('comment', w.comment)).toEqual([]);
    // The older kinds read no recorded body: a lot's row is the lot's.
    expect(await resolve('waterbody', w.a, { waterBodyId: w.b })).toEqual([w.a]);
  });
});

describe('linked at the write', () => {
  test('a moderator’s takedown of each kind shows in its body’s History, in its group', async () => {
    const t = harness();
    const w = await seed(t);
    const mod = t.withIdentity({ subject: 'content-mod' });
    await mod.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: w.pin,
      status: 'hidden',
      reason: 'Not ice',
    });
    await mod.mutation(api.moderation.setModerationStatus, {
      targetType: 'comment',
      targetId: w.comment,
      status: 'hidden',
      reason: 'Rude',
    });
    const onA = await mod.query(api.bodyConsole.history, { waterBodyId: w.a });
    expect(onA.entries.map((e) => [e.action, e.targetType])).toEqual([['hide', 'hazard']]);
    const hazards = await mod.query(api.bodyConsole.history, {
      waterBodyId: w.a,
      group: 'hazards',
    });
    expect(hazards.entries).toHaveLength(1);
    const record = await mod.query(api.bodyConsole.history, { waterBodyId: w.b, group: 'record' });
    expect(record.entries.map((e) => [e.action, e.targetType])).toEqual([['hide', 'comment']]);
    expect(
      (await mod.query(api.bodyConsole.history, { waterBodyId: w.a, group: 'record' })).entries,
    ).toEqual([]);
  });

  test('a takedown and a Restore from the Hazards tab’s taken-down group are in the body’s History', async () => {
    const t = harness();
    const w = await seed(t);
    const mod = t.withIdentity({ subject: 'content-mod' });
    await mod.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: w.pin,
      status: 'removed',
      reason: 'Not ice',
    });
    const down = await mod.query(api.hazardTakedowns.listForBody, {
      waterBodyId: w.a,
      season: seasonOf(NOW),
    });
    expect(down.rows.map((r) => r.hazardId)).toEqual([w.pin]);
    expect(down.rows[0]?.restore).toMatchObject({ ok: true });
    // The group's Restore is the record write, to visible.
    await mod.mutation(api.moderation.setModerationStatus, {
      targetType: 'hazard',
      targetId: w.pin,
      status: 'visible',
      reason: 'It was ice after all',
    });
    const hazards = await mod.query(api.bodyConsole.history, {
      waterBodyId: w.a,
      group: 'hazards',
    });
    expect(hazards.entries.map((e) => [e.action, e.targetId])).toEqual([
      ['restore', w.pin],
      ['remove', w.pin],
    ]);
  });

  test('a Post’s row is on each of its bodies; an alert’s on its body under Access', async () => {
    const t = harness();
    const w = await seed(t);
    const ids = await t.run(async (ctx) => ({
      post: await writeAudit(ctx, {
        actorId: w.mod,
        action: 'hide',
        targetType: 'post',
        targetId: w.post,
        reason: 'r',
        createdAt: NOW,
      }),
      alert: await writeAudit(ctx, {
        actorId: w.mod,
        action: 'pin_access_alert',
        targetType: 'accessAlert',
        targetId: w.alert,
        reason: 'r',
        createdAt: NOW + 1,
      }),
      pattern: await writeAudit(ctx, {
        actorId: w.mod,
        action: 'suppress_recurrence',
        targetType: 'hazardRecurrence',
        targetId: w.pattern,
        reason: 'r',
        metadata: { waterBodyId: w.a },
        createdAt: NOW + 2,
      }),
    }));
    expect(await linksOf(t, ids.post)).toEqual([w.a, w.b].sort());
    expect(await linksOf(t, ids.alert)).toEqual([w.b]);
    expect(await linksOf(t, ids.pattern)).toEqual([w.a]);
    const mod = t.withIdentity({ subject: 'content-mod' });
    const access = await mod.query(api.bodyConsole.history, { waterBodyId: w.b, group: 'access' });
    expect(access.entries.map((e) => e.action)).toEqual(['pin_access_alert']);
  });

  test('a write that erased its target first links by the body it recorded', async () => {
    const t = harness();
    const w = await seed(t);
    const [erased, unrecorded] = await t.run(async (ctx) => {
      await ctx.db.delete(w.pin);
      await ctx.db.delete(w.comment);
      return [
        await writeAudit(ctx, {
          action: 'erase',
          targetType: 'hazard',
          targetId: w.pin,
          reason: 'r',
          metadata: { waterBodyId: w.a },
          createdAt: NOW,
        }),
        // A comment's erasure records no body (only an id of what it was on would be kept, and the
        // record sheet shows none for a comment): linked nowhere.
        await writeAudit(ctx, {
          action: 'erase',
          targetType: 'comment',
          targetId: w.comment,
          reason: 'r',
          createdAt: NOW,
        }),
      ];
    });
    expect(await linksOf(t, erased)).toEqual([w.a]);
    expect(await linksOf(t, unrecorded)).toEqual([]);
    const mod = t.withIdentity({ subject: 'content-mod' });
    const hazards = await mod.query(api.bodyConsole.history, {
      waterBodyId: w.a,
      group: 'hazards',
    });
    expect(hazards.entries.map((e) => e.action)).toEqual(['erase']);
  });

  test('a refiled pin’s rows follow it from the refile on; a merged-away body’s show on its survivor', async () => {
    const t = harness();
    const w = await seed(t);
    const before = await t.run((ctx) =>
      writeAudit(ctx, {
        actorId: w.mod,
        action: 'hide',
        targetType: 'hazard',
        targetId: w.pin,
        reason: 'r',
        createdAt: NOW,
      }),
    );
    await t.run((ctx) => ctx.db.patch(w.pin, { waterBodyId: w.b }));
    const after = await t.run((ctx) =>
      writeAudit(ctx, {
        actorId: w.mod,
        action: 'restore',
        targetType: 'hazard',
        targetId: w.pin,
        reason: 'r',
        createdAt: NOW + 1,
      }),
    );
    expect(await linksOf(t, before)).toEqual([w.a]);
    expect(await linksOf(t, after)).toEqual([w.b]);
    // A merged into B: A's rows read in B's History, as every link of a merged-away body does.
    await t.run((ctx) => ctx.db.patch(w.a, { mergedIntoId: w.b }));
    const mod = t.withIdentity({ subject: 'content-mod' });
    const onB = await mod.query(api.bodyConsole.history, { waterBodyId: w.b, group: 'hazards' });
    expect(onB.entries.map((e) => e.id).sort()).toEqual([before, after].sort());
  });

  test('a content row links without refreshing the library; a body’s own row refreshes it', async () => {
    const t = harness();
    const w = await seed(t);
    const libraryOf = (id: Id<'waterBodies'>) =>
      t.run(async (ctx) => ({
        rows: (
          await ctx.db
            .query('bodyLibraryRows')
            .withIndex('by_body', (q) => q.eq('waterBodyId', id))
            .collect()
        ).length,
        queued: (
          await ctx.db
            .query('bodyLibraryQueue')
            .withIndex('by_body', (q) => q.eq('waterBodyId', id))
            .collect()
        ).length,
      }));
    await t.run(async (ctx) => {
      for (const [targetType, targetId] of [
        ['report', w.ra],
        ['hazard', w.pin],
        ['photo', w.reportPhoto],
        ['hazardRecurrence', w.pattern],
      ] as const) {
        await writeAudit(ctx, {
          actorId: w.mod,
          action: 'hide',
          targetType,
          targetId,
          reason: 'r',
          createdAt: NOW,
        });
      }
    });
    expect(await libraryOf(w.a)).toEqual({ rows: 0, queued: 0 });
    await t.run((ctx) =>
      writeAudit(ctx, {
        actorId: w.mod,
        action: 'set_curated_boost',
        targetType: 'waterbody',
        targetId: w.a,
        reason: 'r',
        createdAt: NOW,
      }),
    );
    expect((await libraryOf(w.a)).rows).toBeGreaterThan(0);
  });

  test('History stays staff’s: a skater can’t read a body’s', async () => {
    const t = harness();
    const w = await seed(t);
    await expect(
      t
        .withIdentity({ subject: 'content-skater' })
        .query(api.bodyConsole.history, { waterBodyId: w.a }),
    ).rejects.toThrow();
  });
});

describe('the backfill', () => {
  /** Rows written before the write linked them: inserted bare, as the log holds them. */
  async function oldRows(t: T, w: World) {
    return t.run(async (ctx) => {
      const row = (
        targetType: (typeof CONTENT_KINDS)[number],
        targetId: string,
        extra: { metadata?: Record<string, unknown>; action?: 'hide' | 'erase' } = {},
      ) =>
        ctx.db.insert('moderationActions', {
          actorId: w.mod,
          action: extra.action ?? 'hide',
          targetType,
          targetId,
          reason: 'an older action',
          createdAt: NOW - 1000,
          ...(extra.metadata !== undefined ? { metadata: extra.metadata } : {}),
        });
      const goneReport = await report(ctx, w.skater, w.a);
      await ctx.db.delete(goneReport);
      return {
        hazard: await row('hazard', w.pin),
        pattern: await row('hazardRecurrence', w.pattern),
        report: await row('report', w.rb),
        post: await row('post', w.post),
        comment: await row('comment', w.comment),
        photo: await row('photo', w.accessPhoto),
        alert: await row('accessAlert', w.alert),
        // An erased Report whose row recorded its body, and one that recorded none.
        recorded: await row('report', goneReport, {
          action: 'erase',
          metadata: { waterBodyId: w.b },
        }),
        gone: await row('report', goneReport, { action: 'erase' }),
        hazardPhoto: await row('photo', w.hazardPhoto),
      };
    });
  }

  test('links each kind, counts what has no body, and a second run changes nothing', async () => {
    const t = harness();
    const w = await seed(t);
    const rows = await oldRows(t, w);
    await t.mutation(internal.auditLinks.backfillContent, {});
    await t.finishAllScheduledFunctions(() => {});
    expect(await linksOf(t, rows.hazard)).toEqual([w.a]);
    expect(await linksOf(t, rows.pattern)).toEqual([w.a]);
    expect(await linksOf(t, rows.report)).toEqual([w.b]);
    expect(await linksOf(t, rows.post)).toEqual([w.a, w.b].sort());
    expect(await linksOf(t, rows.comment)).toEqual([w.b]);
    expect(await linksOf(t, rows.photo)).toEqual([w.b]);
    expect(await linksOf(t, rows.alert)).toEqual([w.b]);
    expect(await linksOf(t, rows.recorded)).toEqual([w.b]);
    expect(await linksOf(t, rows.gone)).toEqual([]);
    expect(await linksOf(t, rows.hazardPhoto)).toEqual([]);
    // The links carry the row's actor and target kind (History's *Who* and *What*).
    const link = await t.run((ctx) =>
      ctx.db
        .query('auditBodyLinks')
        .withIndex('by_action', (q) => q.eq('actionId', rows.hazard))
        .first(),
    );
    expect(link).toMatchObject({ actor: w.mod, targetType: 'hazard', self: false });

    // Run kind by kind without the chain: the totals say what each page did.
    const totals = { rows: 0, linked: 0, alreadyLinked: 0, noBody: 0 };
    for (const kind of CONTENT_KINDS) {
      const out = await t.mutation(internal.auditLinks.backfillContent, { kind, chain: false });
      expect(out.rerunAt).toBeNull();
      totals.rows += out.rows;
      totals.linked += out.linked;
      totals.alreadyLinked += out.alreadyLinked;
      totals.noBody += out.noBody;
    }
    expect(totals).toEqual({ rows: 10, linked: 0, alreadyLinked: 8, noBody: 2 });
  });

  test('pages a kind through its cursor, one row a page, and ends on the last kind', async () => {
    const t = harness();
    const w = await seed(t);
    const rows = await oldRows(t, w);
    let cursor: string | undefined;
    let pages = 0;
    for (;;) {
      const out = await t.mutation(internal.auditLinks.backfillContent, {
        kind: 'report',
        pageSize: 1,
        chain: false,
        ...(cursor !== undefined ? { cursor } : {}),
      });
      pages++;
      if (out.continueCursor === null || out.rows === 0) break;
      cursor = out.continueCursor;
    }
    expect(pages).toBeGreaterThanOrEqual(3);
    expect(await linksOf(t, rows.report)).toEqual([w.b]);
    expect(await linksOf(t, rows.recorded)).toEqual([w.b]);
    const last = await t.mutation(internal.auditLinks.backfillContent, {
      kind: 'accessAlert',
      chain: false,
    });
    expect(last.isDone).toBe(true);
  });

  test('the whole-log backfill passes the content kinds over, counted, for backfillContent', async () => {
    const t = harness();
    const w = await seed(t);
    const rows = await oldRows(t, w);
    const out = await t.mutation(internal.auditLinks.backfill, { chain: false });
    expect(out.content).toBe(10);
    expect(out.linked).toBe(0);
    for (const id of Object.values(rows)) expect(await linksOf(t, id)).toEqual([]);
  });

  /** `n` Report rows on B's live Report, old and bare. */
  const reportRows = (t: T, w: World, n: number) =>
    t.run(async (ctx) => {
      const ids: Id<'moderationActions'>[] = [];
      for (let i = 0; i < n; i++) {
        ids.push(
          await ctx.db.insert('moderationActions', {
            actorId: w.mod,
            action: 'hide',
            targetType: 'report',
            targetId: w.rb,
            reason: 'an older action',
            createdAt: NOW - 1000 + i,
          }),
        );
      }
      return ids;
    });

  test.each([
    // Stopped after one row of four: the re-run's page of two passes over the one counted.
    { pageSize: 4, stopAfter: 1 },
    // Stopped after five of eight: the re-run's page of four is passed over whole, and the next page
    // passes over the fifth.
    { pageSize: 8, stopAfter: 5 },
  ])(
    'a page out of budget re-runs at half from its cursor, nothing skipped or counted twice (%o)',
    async ({ pageSize, stopAfter }) => {
      const t = harness();
      const w = await seed(t);
      const ids = await reportRows(t, w, 11);
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        const first = await t.mutation(internal.auditLinks.backfillContent, {
          kind: 'report',
          pageSize,
          stopAfter,
        });
        expect(first.rerunAt).toBe(pageSize / 2);
        expect(first.rows).toBe(stopAfter);
        await t.finishAllScheduledFunctions(() => {});
        for (const id of ids) expect(await linksOf(t, id)).toEqual([w.b]);
        const done = log.mock.calls.map((c) => String(c[0])).find((l) => l.includes('done'));
        expect(done).toBe(
          'auditLinks.backfillContent: done — 11 rows, 11 links written, 0 rows linked already, ' +
            '0 with no body to link, 0 linked short',
        );
      } finally {
        log.mockRestore();
      }
    },
  );

  test('an ordinary page of Posts goes through in one execution, its page read past half a MiB', async () => {
    const t = harness();
    const w = await seed(t);
    // Thirty rows on the seeded Post, each with a long reason: the page reads ~0.9 MB before any
    // Post is resolved (priced at all ten members' worst, no Post fit after that, and the page
    // halved down to one).
    await t.run(async (ctx) => {
      for (let i = 0; i < 30; i++) {
        await ctx.db.insert('moderationActions', {
          actorId: w.mod,
          action: 'hide',
          targetType: 'post',
          targetId: w.post,
          reason: 'r'.repeat(30_000),
          createdAt: NOW - 1000 + i,
        });
      }
    });
    const out = await t.mutation(internal.auditLinks.backfillContent, {
      kind: 'post',
      chain: false,
    });
    expect(out).toMatchObject({ rows: 30, linked: 60, rerunAt: null });
  });

  test('a Post read short stops its page, and the re-run links it whole; a page of Posts isn’t halved first', async () => {
    const t = harness();
    const w = await seed(t);
    // Two Posts of Reports near a document's weight each: eight in the first (~7 MB), read whole;
    // ten in the second, which the page can afford to start (itself and a member past the reserve)
    // but not to finish — its members are read only as far as the transaction affords.
    const HEAVY = 'x'.repeat(900_000);
    const rows: Id<'moderationActions'>[] = [];
    for (const [p, n] of [8, 10].entries()) {
      // A few heavy Reports a transaction, so no seeding write passes the limit.
      const members: Id<'reports'>[] = [];
      for (let i = 0; i < n; i += 2) {
        members.push(
          ...(await t.run(async (ctx) => {
            const made: Id<'reports'>[] = [];
            for (let k = i; k < i + 2; k++) {
              const r = await report(ctx, w.skater, k % 2 === 0 ? w.a : w.b);
              await ctx.db.patch(r, { subAreaName: HEAVY });
              made.push(r);
            }
            return made;
          })),
        );
      }
      await t.run(async (ctx) => {
        const post = await ctx.db.insert('posts', {
          authorId: w.skater,
          reportIds: members,
          photoIds: [],
          latestSkateEndTime: NOW,
          moderationStatus: 'visible' as const,
          createdAt: NOW,
          updatedAt: NOW,
        });
        rows.push(
          await ctx.db.insert('moderationActions', {
            actorId: w.mod,
            action: 'hide',
            targetType: 'post',
            targetId: post,
            reason: 'an older action',
            createdAt: NOW - 1000 + p,
          }),
        );
      });
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const first = await t.mutation(internal.auditLinks.backfillContent, {
        kind: 'post',
        pageSize: 2,
        chain: true,
      });
      // The first Post went through on a page that had read the page; the second stopped it.
      expect(first).toMatchObject({ rows: 1, linked: 2, rerunAt: 1, isDone: false });
      expect(await linksOf(t, rows[0] as Id<'moderationActions'>)).toEqual([w.a, w.b].sort());
      await t.finishAllScheduledFunctions(() => {});
      // The re-run read the second whole in a transaction of its own: no row linked short.
      expect(await linksOf(t, rows[1] as Id<'moderationActions'>)).toEqual([w.a, w.b].sort());
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  }, 120_000);

  test('a row linked short gets only its missing links, counted as written', async () => {
    const t = harness();
    const w = await seed(t);
    const row = await t.run(async (ctx) => {
      const id = await ctx.db.insert('moderationActions', {
        actorId: w.mod,
        action: 'hide',
        targetType: 'post',
        targetId: w.post,
        reason: 'r',
        createdAt: NOW,
      });
      // As a writer's spent transaction would leave it: linked to A, its member on B unread.
      await ctx.db.insert('auditBodyLinks', {
        actionId: id,
        waterBodyId: w.a,
        action: 'hide',
        self: false,
        createdAt: NOW,
        actor: w.mod,
        targetType: 'post',
      });
      return id;
    });
    const out = await t.mutation(internal.auditLinks.backfillContent, {
      kind: 'post',
      chain: false,
    });
    expect(out).toMatchObject({ rows: 1, linked: 1, alreadyLinked: 0 });
    expect(await linksOf(t, row)).toEqual([w.a, w.b].sort());
  });
});

describe('a writer too spent to read a Post’s members', () => {
  test('links what it read and logs the row for backfillContent, which writes the rest', async () => {
    const t = harness();
    const w = await seed(t);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const actionId = await t.run(async (ctx) => {
        // An inline handler isn't metered by the harness: its meter is set to what a writer near
        // the end of its read budget would see (less than the members' reserve and one more).
        vi.spyOn(ctx.meta, 'getTransactionMetrics').mockResolvedValue({
          bytesRead: { used: 0, remaining: 4.5 * 1024 * 1024 },
        } as Awaited<ReturnType<typeof ctx.meta.getTransactionMetrics>>);
        return writeAudit(ctx, {
          actorId: w.mod,
          action: 'hide',
          targetType: 'post',
          targetId: w.post,
          reason: 'r',
          createdAt: NOW,
        });
      });
      expect(await linksOf(t, actionId)).toEqual([]);
      expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain(
        `audit row ${actionId} on a post left some members`,
      );
      const out = await t.mutation(internal.auditLinks.backfillContent, {
        kind: 'post',
        chain: false,
      });
      expect(out).toMatchObject({ rows: 1, linked: 2 });
      expect(await linksOf(t, actionId)).toEqual([w.a, w.b].sort());
    } finally {
      warn.mockRestore();
    }
  });
});
