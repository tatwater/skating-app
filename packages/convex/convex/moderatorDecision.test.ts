/**
 * **A skater who asked hears the answer, and an alert's author hears a retraction** (D285, B01-5c):
 * the `moderator_decision` type end to end, through the real public mutations — a decision, then the
 * flush, then the inbox read — never the helper alone.
 *
 * - Enqueued where D285 says: every ask a decision closes (its siblings on every page of the drain,
 *   each once), a drawing's review, a moderator's retraction of someone else's live alert. Not an ask
 *   a script filed, not a verdict recorded on an alert its author already withdrew, not a fake person.
 * - Held at the flush to the decision's own row: an undo inside the settle window drops the message;
 *   an undo after it leaves the message standing.
 * - Served only to a client that says it words the type (`knows`); every older build reads `unknown`.
 */

import {
  describeNotification,
  NOTIFICATION_PREF_DEFAULTS,
  NOTIFICATION_TYPES,
  type NotificationView,
  PRIVACY_NOTICE_SHA256,
  PRIVACY_NOTICE_VERSION,
  requestNameKeyFor,
  TERMS,
  TERMS_SHA256,
} from '@skating/core';
import { makeFunctionReference } from 'convex/server';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { describe, expect, test, vi } from 'vitest';
import { patchBody } from '../test/bodyFixtures';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  AXES,
  fileMember,
  flagSource,
  RECONCILE_COST,
  requestSource,
  type TxCost,
} from './lib/inboxItems';
import {
  enqueueActorNotification,
  enqueueModeratorDecision,
  recipientWants,
  settleReadCost,
} from './lib/notificationQueue';
import { parsePayload } from './lib/notificationResolve';
import { REQUEST_SIBLINGS_MAX, siblingCost } from './lib/requestDecisions';
import { SEED_CLERK_PREFIX } from './lib/seedPeople';
import { BATCH_LIMITS } from './notifications';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
type As = ReturnType<T['withIdentity']>;
const NOW = Date.now();

/** Every toggle as a fresh profile has it — `moderatorDecision` on (D285). */
const PREFS = { ...NOTIFICATION_PREF_DEFAULTS };

const SQUARE = (x: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [x - 0.5, -0.5],
      [x - 0.5, 0.5],
      [x + 0.5, 0.5],
      [x + 0.5, -0.5],
      [x - 0.5, -0.5],
    ],
  ],
});

async function person(
  t: T,
  subject: string,
  role: 'member' | 'moderator' | 'admin' = 'member',
  prefs: Partial<Doc<'profiles'>['notificationPrefs']> = PREFS,
): Promise<{ id: Id<'profiles'>; as: As }> {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Test-Person`,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: prefs as Doc<'profiles'>['notificationPrefs'],
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active',
      createdAt: NOW,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function lake(t: T, externalId: string, x: number): Promise<Id<'waterBodies'>> {
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: [
      {
        source: 'osm',
        states: ['NH'],
        externalId,
        osmId: externalId,
        name: `Pond ${externalId.slice(4)}`,
        type: 'lakePond',
        polygon: SQUARE(x),
        bbox: { minLat: -0.5, minLng: x - 0.5, maxLat: 0.5, maxLng: x + 0.5 },
        centroid: { lat: 0, lng: x },
        surfaceAreaSqM: 1_000_000,
      },
    ],
  });
  const row = (await t.run((ctx) => ctx.db.query('waterBodies').collect())).find(
    (b) => b.externalId === externalId,
  );
  return row?._id as Id<'waterBodies'>;
}

/** Staff, an asker, an active lake and a dormant one. */
async function world() {
  const t = harness();
  const admin = await person(t, 'admin', 'admin');
  const mod = await person(t, 'mod', 'moderator');
  const asker = await person(t, 'asker');
  const active = await lake(t, 'osm/A', 0);
  const dormant = await lake(t, 'osm/B', 3);
  await t.run((ctx) =>
    patchBody(ctx, dormant, { dormant: { since: NOW, reason: 'inactive' as const } }),
  );
  return { t, admin, mod, asker, active, dormant };
}
type W = Awaited<ReturnType<typeof world>>;

const activate = (w: W, by: As = w.asker.as) =>
  by.mutation(api.corpusRequests.create, {
    kind: 'activate',
    coord: { lat: 0.2, lng: 3.2 },
    waterBodyId: w.dormant,
  });

/** A moment for the wall clock to pass the asks (a decision drains those that existed by its now). */
const settle = () => new Promise((resolve) => setTimeout(resolve, 25));

/** Every continuation a decision or undo scheduled, run to its end — each its own execution. */
async function drainAll(t: T): Promise<number> {
  const seen = new Set<string>();
  for (let pages = 0; pages < 400; pages++) {
    const next = (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())).find(
      (s) => !seen.has(s._id) && s.state.kind === 'pending' && CONTINUATIONS.has(s.name),
    );
    if (!next) return pages;
    seen.add(next._id);
    await t.mutation(makeFunctionReference<'mutation'>(next.name), next.args[0] as never);
  }
  throw new Error('a continuation never ended');
}
const CONTINUATIONS = new Set([
  'corpusRequests:closeSiblings',
  'inboxWrites:reopenRequestsRest',
  'inboxWrites:closeRequestsRest',
]);

const queueRows = (t: T) => t.run((ctx) => ctx.db.query('notificationQueue').collect());
const inboxRows = (t: T) => t.run((ctx) => ctx.db.query('notifications').collect());

/** Every queued row due now, unflushed. */
const makeDue = (t: T) =>
  t.run(async (ctx) => {
    for (const row of await ctx.db.query('notificationQueue').collect()) {
      await ctx.db.patch(row._id, { flushAfter: Date.now() - 1 });
    }
  });

/**
 * Make every queued row due and flush until the queue is empty — the cron's work, done now. Each
 * flush is a transaction of its own (the harness holds each to Convex's limits); a large queue takes
 * several, as the flush's own continuation would.
 */
async function flushAllDue(t: T): Promise<Doc<'notifications'>[]> {
  for (let pass = 0; pass < 20; pass++) {
    const rows = await queueRows(t);
    if (rows.length === 0) break;
    await t.run(async (ctx) => {
      for (const row of rows) await ctx.db.patch(row._id, { flushAfter: Date.now() - 1 });
    });
    await t.mutation(internal.notifications.flushNotificationQueue, {});
  }
  expect(await queueRows(t)).toEqual([]);
  return inboxRows(t);
}

/** The person's inbox as a build that words the type reads it — and as one that doesn't. */
async function inboxOf(as: As, knows?: readonly string[]): Promise<NotificationView[]> {
  const page = await as.query(api.notifications.list, {
    paginationOpts: { numItems: 50, cursor: null },
    ...(knows !== undefined ? { knows: [...knows] } : {}),
  });
  return page.page as NotificationView[];
}
const KNOWS = NOTIFICATION_TYPES;

/** The decision rows the audit log holds for `targetId`, newest first. */
const decisionOf = (t: T, action: Doc<'moderationActions'>['action'], targetId: string) =>
  t.run(async (ctx) =>
    (await ctx.db.query('moderationActions').collect())
      .filter((r) => r.action === action && r.targetId === targetId)
      .sort((a, b) => b._creationTime - a._creationTime)
      .at(0),
  );

const undo = (w: W, actionId: Id<'moderationActions'> | undefined, as: As = w.admin.as) =>
  as.mutation(api.undo.run, { actionId: actionId as Id<'moderationActions'>, reason: 'Undone' });

describe('an ask’s decision tells its asker (D285)', () => {
  test('a decline reaches the asker with the moderator’s note; an older build reads it as unknown', async () => {
    const w = await world();
    const requestId = await activate(w);
    await w.admin.as.mutation(api.corpusRequests.decline, {
      requestId,
      note: 'No public way in this winter',
    });
    const queued = await queueRows(w.t);
    expect(queued.map((r) => [r.userId, r.kind, r.type])).toEqual([
      [w.asker.id, 'request_decided', 'moderator_decision'],
    ]);
    // Settling, not sent: nothing reaches the inbox until the window has passed.
    expect(queued[0]?.flushAfter).toBeGreaterThan(Date.now());
    await w.t.mutation(internal.notifications.flushNotificationQueue, {});
    expect(await inboxRows(w.t)).toEqual([]);

    const delivered = await flushAllDue(w.t);
    expect(delivered.map((n) => [n.userId, n.type])).toEqual([[w.asker.id, 'moderator_decision']]);
    const [view] = await inboxOf(w.asker.as, KNOWS);
    expect(view).toMatchObject({
      type: 'moderator_decision',
      about: 'activate',
      outcome: 'declined',
      body: { id: w.dormant, name: 'Pond B' },
      note: 'No public way in this winter',
    });
    expect(describeNotification(view as NotificationView)).toEqual({
      title: 'Your request to add Pond B to the map was declined',
      detail: 'No public way in this winter',
      target: { kind: 'water', id: w.dormant },
    });
    // A build installed before the type (no `knows`) gets the row every build words.
    expect((await inboxOf(w.asker.as)).map((v) => v.type)).toEqual(['unknown']);
    // The moderator who decided is told nothing.
    expect(await inboxOf(w.admin.as, KNOWS)).toEqual([]);
  });

  test('an approval tells the asker what it did, naming the lake', async () => {
    const w = await world();
    const requestId = await activate(w);
    await w.admin.as.mutation(api.corpusRequests.approve, { requestId });
    await flushAllDue(w.t);
    const [view] = await inboxOf(w.asker.as, KNOWS);
    expect(view).toMatchObject({ about: 'activate', outcome: 'approved', body: { id: w.dormant } });
    expect(describeNotification(view as NotificationView).title).toBe(
      'Gli added Pond B to the map',
    );
  });

  test('an approved admit names the lake it admitted', async () => {
    const w = await world();
    const requestId = await w.t.run(async (ctx) => {
      const id = await ctx.db.insert('waterBodyRequests', {
        kind: 'admit',
        status: 'open',
        requesterId: w.asker.id,
        coord: { lat: 30.5, lng: 30.5 },
        candidate: {
          source: '3dhp',
          externalId: 'catalog/new',
          name: 'Found Pond',
          featureType: 390,
          cls: 'lakePond',
          polygon: SQUARE(30.5) as never,
          bbox: { minLat: -0.5, minLng: 30, maxLat: 0.5, maxLng: 31 },
          centroid: { lat: 0, lng: 30.5 },
          surfaceAreaSqM: 1_000_000,
          serviceUrl: 'https://example.invalid/3dhp',
          fetchedAt: NOW - 1000,
        },
        candidateExternalId: 'catalog/new',
        resolvedAt: NOW - 1000,
        createdAt: NOW - 10_000,
      });
      await fileMember(ctx, requestSource(id));
      return id;
    });
    await w.admin.as.mutation(api.corpusRequests.approve, { requestId });
    const admitted = (await w.t.run((ctx) => ctx.db.get(requestId)))?.admittedWaterBodyId;
    expect(admitted).toBeDefined();
    await flushAllDue(w.t);
    const [view] = await inboxOf(w.asker.as, KNOWS);
    expect(view).toMatchObject({
      about: 'admit',
      outcome: 'approved',
      body: { id: admitted, name: 'Found Pond' },
    });
  });

  test('a declined admit has no lake yet, and still reads as a sentence', async () => {
    const w = await world();
    const requestId = await w.asker.as.mutation(api.corpusRequests.create, {
      kind: 'admit',
      coord: { lat: 30, lng: 30 },
    });
    await w.admin.as.mutation(api.corpusRequests.decline, { requestId, note: 'Not a pond' });
    await flushAllDue(w.t);
    const [view] = await inboxOf(w.asker.as, KNOWS);
    expect(view).toMatchObject({ about: 'admit', outcome: 'declined', body: null });
    expect(describeNotification(view as NotificationView)).toEqual({
      title: 'Your request to add a lake was declined',
      detail: 'Not a pond',
      target: null,
    });
  });

  test('a decline closing many siblings across several pages tells every asker exactly once', async () => {
    const w = await world();
    // The decision's whole reach: the primary and its cap of siblings, each a different person.
    const n = REQUEST_SIBLINGS_MAX + 1;
    const askers: Id<'profiles'>[] = [];
    for (let start = 0; start < n; start += 100) {
      askers.push(
        ...(await w.t.run(async (ctx) => {
          const out: Id<'profiles'>[] = [];
          for (let i = start; i < Math.min(start + 100, n); i++) {
            out.push(
              await ctx.db.insert('profiles', {
                clerkUserId: `s${i}`,
                displayName: `s${i} Test-Person`,
                username: `s${i}`,
                driveTimePrefMinutes: 60,
                profileVisibility: 'public',
                notificationPrefs: PREFS,
                dateOfBirth: Date.UTC(1990, 0, 1),
                reputationPoints: 0,
                role: 'member',
                status: 'active',
                createdAt: NOW,
              }),
            );
          }
          return out;
        })),
      );
    }
    const asks = await bayAsks(w.t, w.active, askers);
    await settle();
    // The scheduler held: its pages run only as the drain runs them, so the drain counts every one.
    // On real timers a zero-delay page fires by itself between the drain's reads, and the count
    // depends on how loaded the machine is (alone, the whole chain ran before the drain looked: 0).
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let pages: number;
    try {
      await w.admin.as.mutation(api.corpusRequests.decline, {
        requestId: asks[0] as Id<'waterBodyRequests'>,
        note: 'Not its own place',
      });
      pages = await drainAll(w.t);
    } finally {
      vi.useRealTimers();
    }
    // More than one page: the drain's continuations, each its own transaction.
    expect(pages).toBeGreaterThanOrEqual(2);
    const queued = await queueRows(w.t);
    expect(queued).toHaveLength(n);
    expect(new Set(queued.map((r) => r.userId))).toEqual(new Set(askers));
    const delivered = await flushAllDue(w.t);
    expect(delivered).toHaveLength(n);
    expect(new Set(delivered.map((r) => r.userId))).toEqual(new Set(askers));
    // 5x headroom over its time when every package's suite runs at once (CI's `pnpm test`: 13–85 s,
    // the most under the range-counting harness).
  }, 450_000);

  test('an ask a script filed tells no one — its requester is staff, and nobody asked (D289)', async () => {
    const w = await world();
    const seedAsk = await w.t.run((ctx) =>
      ctx.db.insert('waterBodyRequests', {
        kind: 'name_bay',
        status: 'open',
        origin: 'seed',
        requesterId: w.mod.id,
        coord: { lat: 0.2, lng: 0.2 },
        waterBodyId: w.active,
        name: 'Shaker Cove',
        nameKey: requestNameKeyFor('name_bay', 'Shaker Cove'),
        createdAt: NOW - 1000,
      }),
    );
    // Its app-filed sibling is told; the script's ask is not, whoever decides it.
    const appAsk = await w.asker.as.mutation(api.corpusRequests.create, {
      kind: 'name_bay',
      coord: { lat: 0.2, lng: 0.2 },
      waterBodyId: w.active,
      name: 'Shaker Cove',
    });
    await settle();
    await w.admin.as.mutation(api.corpusRequests.decline, { requestId: seedAsk, note: 'No' });
    await drainAll(w.t);
    const statuses = await w.t.run(async (ctx) => [
      (await ctx.db.get(seedAsk))?.status,
      (await ctx.db.get(appAsk))?.status,
    ]);
    expect(statuses).toEqual(['declined', 'declined']);
    expect((await queueRows(w.t)).map((r) => r.userId)).toEqual([w.asker.id]);
  });

  test('an undo inside the window drops the message; the decision decided again is one message', async () => {
    const w = await world();
    const requestId = await activate(w);
    await w.admin.as.mutation(api.corpusRequests.decline, { requestId, note: 'No' });
    await undo(w, (await decisionOf(w.t, 'decline_request', requestId))?._id);
    expect((await w.t.run((ctx) => ctx.db.get(requestId)))?.status).toBe('open');
    expect(await flushAllDue(w.t)).toEqual([]);

    // Declined, undone, declined again inside one window: one message, about the last decision.
    await w.admin.as.mutation(api.corpusRequests.decline, { requestId, note: 'First' });
    await undo(w, (await decisionOf(w.t, 'decline_request', requestId))?._id);
    await w.mod.as.mutation(api.corpusRequests.decline, { requestId, note: 'Second' });
    expect(await queueRows(w.t)).toHaveLength(1);
    await flushAllDue(w.t);
    expect((await inboxOf(w.asker.as, KNOWS)).map((v) => (v as { note?: string }).note)).toEqual([
      'Second',
    ]);
  });

  test('a row already due when its decision is undone and made again: only the new decision is told', async () => {
    const w = await world();
    const requestId = await activate(w);
    await w.admin.as.mutation(api.corpusRequests.decline, { requestId, note: 'First' });
    // Due but not yet flushed: a later event can't join it, so the next decision gets a row of its own.
    await makeDue(w.t);
    await undo(w, (await decisionOf(w.t, 'decline_request', requestId))?._id);
    await w.mod.as.mutation(api.corpusRequests.decline, { requestId, note: 'Second' });
    expect(await queueRows(w.t)).toHaveLength(2);
    // The first row's decision was undone: the ask is closed again, but by another row.
    expect(await flushAllDue(w.t)).toHaveLength(1);
    expect((await inboxOf(w.asker.as, KNOWS)).map((v) => (v as { note?: string }).note)).toEqual([
      'Second',
    ]);
  });

  test('the undo of a reopen declines again inside the window — the message stands, once', async () => {
    const w = await world();
    const requestId = await activate(w);
    await w.admin.as.mutation(api.corpusRequests.decline, { requestId, note: 'No' });
    await undo(w, (await decisionOf(w.t, 'decline_request', requestId))?._id);
    await undo(w, (await decisionOf(w.t, 'reopen_request', requestId))?._id, w.mod.as);
    expect((await w.t.run((ctx) => ctx.db.get(requestId)))?.status).toBe('declined');
    const delivered = await flushAllDue(w.t);
    expect(delivered).toHaveLength(1);
    expect((await inboxOf(w.asker.as, KNOWS))[0]).toMatchObject({
      outcome: 'declined',
      note: 'No',
    });
  });

  test('an undo after the window: the message has gone, and stands', async () => {
    const w = await world();
    const requestId = await activate(w);
    await w.admin.as.mutation(api.corpusRequests.decline, { requestId, note: 'No' });
    expect(await flushAllDue(w.t)).toHaveLength(1);
    await undo(w, (await decisionOf(w.t, 'decline_request', requestId))?._id);
    expect((await w.t.run((ctx) => ctx.db.get(requestId)))?.status).toBe('open');
    // The undo sends nothing of its own, and takes nothing back.
    expect(await flushAllDue(w.t)).toHaveLength(1);
    expect((await inboxOf(w.asker.as, KNOWS)).map((v) => v.type)).toEqual(['moderator_decision']);
  });
});

describe('a drawing’s review tells the person who drew it (D285)', () => {
  let tracks = 0;
  const drawn = async (w: W, by: { as: As } = w.asker) => {
    const T0 = Date.UTC(2026, 0, 15, 14);
    const i = tracks++;
    const activityId = await by.as.mutation(api.gpsActivities.ingestTrack, {
      idempotencyKey: `track-${i}`,
      // Each drawing on water of its own, far from the last.
      path: {
        type: 'LineString',
        coordinates: Array.from({ length: 20 }, (_, k) => [40 + i + k * 0.01, 40.5]),
      },
      startTime: T0,
      endTime: T0 + 45 * 60_000,
    });
    return by.as.mutation(api.waterBodies.create, {
      name: 'Hidden Pond',
      type: 'lakePond',
      activityId,
      confirmedNew: true,
    });
  };

  test('an approval and a rejection each reach the drawer; a rejection carries no reason', async () => {
    const w = await world();
    const kept = await drawn(w);
    await w.admin.as.mutation(api.waterBodies.approve, { waterBodyId: kept });
    await flushAllDue(w.t);
    const [approved] = await inboxOf(w.asker.as, KNOWS);
    expect(approved).toMatchObject({ about: 'drawn', outcome: 'approved', body: { id: kept } });
    expect(describeNotification(approved as NotificationView).title).toBe(
      'Gli added Hidden Pond, the lake you drew, to the map',
    );

    const other = await person(w.t, 'drawer2');
    const gone = await drawn(w, other);
    await w.admin.as.mutation(api.waterBodies.reject, {
      waterBodyId: gone,
      reason: 'A puddle on a parking lot',
    });
    await flushAllDue(w.t);
    const [rejected] = await inboxOf(other.as, KNOWS);
    expect(rejected).toMatchObject({ about: 'drawn', outcome: 'rejected' });
    expect(rejected).not.toHaveProperty('note');
    expect(describeNotification(rejected as NotificationView)).toEqual({
      title: 'Gli didn’t add Hidden Pond, the lake you drew, to the map',
      target: null,
    });
  });

  test('a return to review inside the window drops it; after the window the message stands', async () => {
    const w = await world();
    const body = await drawn(w);
    await w.admin.as.mutation(api.waterBodies.approve, { waterBodyId: body });
    await undo(w, (await decisionOf(w.t, 'approve_waterbody', body))?._id);
    expect((await w.t.run((ctx) => ctx.db.get(body)))?.reviewStatus).toBe('pending');
    expect(await flushAllDue(w.t)).toEqual([]);

    await w.admin.as.mutation(api.waterBodies.reject, { waterBodyId: body });
    expect(await flushAllDue(w.t)).toHaveLength(1);
    await undo(w, (await decisionOf(w.t, 'reject_waterbody', body))?._id);
    expect(await flushAllDue(w.t)).toHaveLength(1);
  });

  test('a review’s row already due when it is undone and made again: only the new review is told', async () => {
    const w = await world();
    const body = await drawn(w);
    await w.admin.as.mutation(api.waterBodies.approve, { waterBodyId: body });
    await makeDue(w.t);
    await undo(w, (await decisionOf(w.t, 'approve_waterbody', body))?._id);
    await w.mod.as.mutation(api.waterBodies.approve, { waterBodyId: body });
    expect(await queueRows(w.t)).toHaveLength(2);
    // Approved again, but the first row's approval was undone: one message.
    expect(await flushAllDue(w.t)).toHaveLength(1);
  });

  // R10-B, ruled: the drawer is told of a merge whatever the drawing's review — the approval's own
  // message is dropped once the body is merged away, so the merge's is the one that tells them.
  test('an approved drawing merged inside the approval’s window: exactly one message, the merge’s', async () => {
    const w = await world();
    const body = await drawn(w);
    await w.admin.as.mutation(api.waterBodies.approve, { waterBodyId: body });
    expect(await queueRows(w.t)).toHaveLength(1);
    await w.admin.as.mutation(api.waterBodies.merge, {
      survivorId: w.active,
      loserId: body,
      reason: 'The same pond',
    });
    expect((await w.t.run((ctx) => ctx.db.get(body)))?.dedupStatus).toBe('merged');
    expect(await flushAllDue(w.t)).toHaveLength(1);
    const told = await inboxOf(w.asker.as, KNOWS);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ about: 'drawn', outcome: 'merged', body: { id: w.active } });
  });

  test('a drawing approved long ago, then merged: one message more, the merge’s', async () => {
    const w = await world();
    const body = await drawn(w);
    await w.admin.as.mutation(api.waterBodies.approve, { waterBodyId: body });
    expect(await flushAllDue(w.t)).toHaveLength(1);
    await w.admin.as.mutation(api.waterBodies.merge, { survivorId: w.active, loserId: body });
    expect(await flushAllDue(w.t)).toHaveLength(2);
    expect(
      (await inboxOf(w.asker.as, KNOWS)).map((v) => (v as { outcome: string }).outcome).sort(),
    ).toEqual(['approved', 'merged']);
  });

  test('an approved drawing’s merge undone inside its window tells no one of it', async () => {
    const w = await world();
    const body = await drawn(w);
    await w.admin.as.mutation(api.waterBodies.approve, { waterBodyId: body });
    await flushAllDue(w.t);
    const { actionId } = await w.admin.as.mutation(api.waterBodies.merge, {
      survivorId: w.active,
      loserId: body,
    });
    expect(await queueRows(w.t)).toHaveLength(1);
    await undo(w, actionId, w.mod.as);
    await w.t.finishAllScheduledFunctions(() => {});
    expect((await w.t.run((ctx) => ctx.db.get(body)))?.dedupStatus).not.toBe('merged');
    await flushAllDue(w.t);
    expect(
      (await inboxOf(w.asker.as, KNOWS)).map((v) => (v as { outcome: string }).outcome),
    ).toEqual(['approved']);
  });

  test('a review undone and made again inside the window is one message, about the last review', async () => {
    const w = await world();
    const body = await drawn(w);
    await w.admin.as.mutation(api.waterBodies.approve, { waterBodyId: body });
    await undo(w, (await decisionOf(w.t, 'approve_waterbody', body))?._id);
    await w.mod.as.mutation(api.waterBodies.reject, { waterBodyId: body });
    expect(await queueRows(w.t)).toHaveLength(1);
    await flushAllDue(w.t);
    expect(
      (await inboxOf(w.asker.as, KNOWS)).map((v) => (v as { outcome: string }).outcome),
    ).toEqual(['rejected']);
  });
});

describe('a drawing merged into a known body tells the person who drew it (B01-5d)', () => {
  /**
   * A pending drawing marked merged as `mergeBodyInto` leaves it, its merge row, and the merge's
   * message queued — the queue's own contract, apart from the merge that writes it.
   */
  const mergedDrawing = async (w: W) => {
    const drawing = await lake(w.t, 'osm/D', 6);
    return w.t.run(async (ctx) => {
      await ctx.db.patch(drawing, {
        source: 'user',
        createdByUserId: w.asker.id,
        reviewStatus: 'merged',
        dedupStatus: 'merged',
        mergedIntoId: w.active,
      });
      const actionId = await ctx.db.insert('moderationActions', {
        actorId: w.admin.id,
        action: 'merge_waterbody',
        targetType: 'waterbody',
        targetId: drawing,
        reason: 'The same pond',
        createdAt: Date.now(),
      });
      await enqueueModeratorDecision(ctx, {
        recipientId: w.asker.id,
        deciderId: w.admin.id,
        trigger: { kind: 'request_decided', waterBodyId: drawing, outcome: 'merged', actionId },
      });
      return { drawing, actionId };
    });
  };

  test('the merge reaches the drawer once, naming the body it was merged into', async () => {
    const w = await world();
    await mergedDrawing(w);
    expect(await flushAllDue(w.t)).toHaveLength(1);
    const [merged] = await inboxOf(w.asker.as, KNOWS);
    expect(merged).toMatchObject({ about: 'drawn', outcome: 'merged', body: { id: w.active } });
    expect(describeNotification(merged as NotificationView).title).toBe(
      'Your drawing was merged into Pond A — anything you reported there moved with it',
    );
  });

  test('the merge undone inside the window drops it: a row undoing the merge row', async () => {
    const w = await world();
    const { actionId, drawing } = await mergedDrawing(w);
    await w.t.run(async (ctx) => {
      await ctx.db.insert('moderationActions', {
        actorId: w.admin.id,
        action: 'unmerge_waterbody',
        targetType: 'waterbody',
        targetId: drawing,
        reason: 'Not the same pond',
        undoesActionId: actionId,
        createdAt: Date.now(),
      });
    });
    expect(await flushAllDue(w.t)).toEqual([]);
  });

  test('a drawing no longer merged away tells no one', async () => {
    const w = await world();
    const { drawing } = await mergedDrawing(w);
    await w.t.run((ctx) =>
      ctx.db.patch(drawing, {
        dedupStatus: 'clean',
        mergedIntoId: undefined,
        reviewStatus: 'pending',
      }),
    );
    expect(await flushAllDue(w.t)).toEqual([]);
  });

  test('an ask is never merged: a merged outcome on an ask is dropped at the flush', async () => {
    const w = await world();
    const requestId = await activate(w);
    await w.t.run(async (ctx) => {
      const actionId = await ctx.db.insert('moderationActions', {
        actorId: w.admin.id,
        action: 'merge_waterbody',
        targetType: 'waterbody',
        targetId: w.dormant,
        reason: 'x',
        createdAt: Date.now(),
      });
      await enqueueModeratorDecision(ctx, {
        recipientId: w.asker.id,
        deciderId: w.admin.id,
        trigger: { kind: 'request_decided', requestId, outcome: 'merged', actionId },
      });
    });
    expect(await queueRows(w.t)).toHaveLength(1);
    expect(await flushAllDue(w.t)).toEqual([]);
  });
});

describe('a moderator’s retraction tells the alert’s author (D285)', () => {
  const alert = async (w: W, extra: Partial<Doc<'accessAlerts'>> = {}) =>
    w.t.run(async (ctx) => {
      const putInId = await ctx.db.insert('putIns', {
        waterBodyId: w.active,
        coord: { lat: 0.1, lng: 0.1 },
        source: 'osm',
        status: 'visible',
        name: 'North Ramp',
        createdAt: NOW,
      });
      return ctx.db.insert('accessAlerts', {
        targetType: 'put_in',
        putInId,
        waterBodyId: w.active,
        reason: 'gate_locked',
        kind: 'blocker',
        createdByUserId: w.asker.id,
        createdAt: NOW,
        season: 2026,
        status: 'active',
        expiresAt: NOW + 86_400_000,
        confirmCount: 0,
        denyCount: 0,
        ...extra,
      });
    });

  test('the Inbox’s Retract reaches the author, naming the spot and never the reason', async () => {
    const w = await world();
    const accessAlertId = await alert(w);
    const filer = await person(w.t, 'filer');
    const flagId = await filer.as.mutation(api.contentFlags.flag, {
      targetType: 'accessAlert',
      targetId: accessAlertId,
      reason: 'other',
      note: 'The gate was open',
    });
    const itemId = await w.t.run(async (ctx) => {
      await fileMember(ctx, flagSource(flagId));
      const m = await ctx.db
        .query('inboxItemMembers')
        .withIndex('by_source', (q) => q.eq('sourceTable', 'contentFlags').eq('sourceId', flagId))
        .first();
      return m?.itemId as Id<'inboxItems'>;
    });
    await w.mod.as.mutation(api.inboxWrites.alertVerdict, {
      itemId,
      verb: 'retract',
      reason: 'A false claim, again',
    });
    await flushAllDue(w.t);
    const views = await inboxOf(w.asker.as, KNOWS);
    const decision = views.find((v) => v.type === 'moderator_decision');
    expect(decision).toEqual(
      expect.objectContaining({
        about: 'accessAlert',
        outcome: 'retracted',
        body: { id: w.active, name: 'Pond A' },
        place: 'North Ramp',
      }),
    );
    expect(decision).not.toHaveProperty('note');
    expect(describeNotification(decision as NotificationView).title).toBe(
      'A moderator took down your access alert at North Ramp, Pond A',
    );
  });

  test('an unretraction inside the window drops it; after the window the message stands', async () => {
    const w = await world();
    const accessAlertId = await alert(w);
    await w.mod.as.mutation(api.accessAlerts.retract, { accessAlertId, reason: 'False' });
    await undo(w, (await decisionOf(w.t, 'retract_access_alert', accessAlertId))?._id);
    expect((await w.t.run((ctx) => ctx.db.get(accessAlertId)))?.status).toBe('active');
    expect(await flushAllDue(w.t)).toEqual([]);

    await w.mod.as.mutation(api.accessAlerts.retract, { accessAlertId, reason: 'False' });
    expect(await flushAllDue(w.t)).toHaveLength(1);
    await undo(w, (await decisionOf(w.t, 'retract_access_alert', accessAlertId))?._id);
    expect(await flushAllDue(w.t)).toHaveLength(1);
  });

  test('a row already due when its retraction is undone and made again: only the new retraction is told', async () => {
    const w = await world();
    const accessAlertId = await alert(w);
    await w.mod.as.mutation(api.accessAlerts.retract, { accessAlertId, reason: 'False' });
    // Due but not yet flushed: the next retraction can't join it, so it gets a row of its own.
    await makeDue(w.t);
    await undo(w, (await decisionOf(w.t, 'retract_access_alert', accessAlertId))?._id);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await w.mod.as.mutation(api.accessAlerts.retract, { accessAlertId, reason: 'False again' });
    expect(await queueRows(w.t)).toHaveLength(2);
    // Retracted again, by the same hand — but not by the first row's retraction: one message.
    expect(await flushAllDue(w.t)).toHaveLength(1);
  });

  test('a retraction recorded at the same instant by another hand is not this row’s', async () => {
    const w = await world();
    const accessAlertId = await alert(w);
    // The alert retracted by the moderator at `at`; a queued message naming an audit row by the admin
    // at that same instant — the actor check is all that tells them apart.
    const at = NOW + 1_000;
    await w.t.run(async (ctx) => {
      await ctx.db.patch(accessAlertId, {
        status: 'retracted',
        retractedByUserId: w.mod.id,
        retractedAt: at,
        expiresAt: undefined,
      });
      const actionId = await ctx.db.insert('moderationActions', {
        actorId: w.admin.id,
        action: 'retract_access_alert',
        targetType: 'accessAlert',
        targetId: accessAlertId,
        reason: 'False',
        createdAt: at,
      });
      await enqueueModeratorDecision(ctx, {
        recipientId: w.asker.id,
        deciderId: w.admin.id,
        trigger: { kind: 'alert_retracted', accessAlertId, actionId },
      });
    });
    expect(await queueRows(w.t)).toHaveLength(1);
    expect(await flushAllDue(w.t)).toEqual([]);
  });

  test('a pinned alert is live: its retraction tells its author too', async () => {
    const w = await world();
    const accessAlertId = await alert(w, { status: 'official', expiresAt: undefined });
    await w.mod.as.mutation(api.accessAlerts.retract, { accessAlertId, reason: 'Gone' });
    expect((await queueRows(w.t)).map((r) => [r.userId, r.kind])).toEqual([
      [w.asker.id, 'alert_retracted'],
    ]);
  });

  test('an alert past its expiry the sweep hasn’t reached is over: its retraction tells no one; the boundary is the reads’', async () => {
    const at = Date.UTC(2026, 11, 1, 12);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(at);
    try {
      const w = await world();
      // Each still stored `active`: its term ended a minute ago, ends about now, or has time to run.
      const terms = [at - 60_000, at, at + 1, at + 2, at + 60_000];
      const told: string[] = [];
      const expected: string[] = [];
      let edge: string | null = null;
      for (const expiresAt of terms) {
        const accessAlertId = await alert(w, { expiresAt });
        await w.mod.as.mutation(api.accessAlerts.retract, { accessAlertId, reason: 'False' });
        const row = await w.t.run((ctx) => ctx.db.get(accessAlertId));
        expect(row?.status).toBe('retracted');
        // Live as every read decides it, at the retraction's own instant: `expiresAt > now`.
        if (expiresAt > (row?.retractedAt as number)) expected.push(accessAlertId);
        if (expiresAt === row?.retractedAt) edge = accessAlertId;
        const queued = await queueRows(w.t);
        if (
          queued.some(
            (r) => (r.trigger as { accessAlertId?: string }).accessAlertId === accessAlertId,
          )
        )
          told.push(accessAlertId);
      }
      expect(told).toEqual(expected);
      // The rule bit both ways, and at the boundary: a term ending at the retraction's very instant
      // is over (the harness's clock, held, moves a millisecond a transaction — so one term lands on it).
      expect(edge).not.toBeNull();
      expect(told).not.toContain(edge);
      expect(expected.length).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });

  test('an alert live when retracted, its term ending before the flush: its author is told once', async () => {
    const w = await world();
    const accessAlertId = await alert(w, { expiresAt: Date.now() + 30_000 });
    await w.mod.as.mutation(api.accessAlerts.retract, { accessAlertId, reason: 'False' });
    // The retraction cleared its term; the old one passing changes nothing at the flush.
    await w.t.run((ctx) => ctx.db.patch(accessAlertId, { expiresAt: Date.now() - 1 }));
    expect(await flushAllDue(w.t)).toHaveLength(1);
  });

  test('no message for an alert its author already withdrew, nor for one already over', async () => {
    const w = await world();
    // Withdrawn by its author, then a moderator's verdict recorded on it (D248): nothing is sent.
    const withdrawn = await alert(w);
    await w.asker.as.mutation(api.accessAlerts.retract, { accessAlertId: withdrawn });
    await w.mod.as.mutation(api.accessAlerts.retract, {
      accessAlertId: withdrawn,
      reason: 'A pattern of false claims',
    });
    expect(
      await w.t.run(async (ctx) =>
        (await ctx.db.query('contentVerdicts').collect()).map((v) => v.kind),
      ),
    ).toEqual(['retracted']);
    // Expired and resolved: over already, live for nobody.
    for (const status of ['expired', 'resolved'] as const) {
      const over = await alert(w, { status });
      await w.mod.as.mutation(api.accessAlerts.retract, { accessAlertId: over, reason: 'Wrong' });
      expect((await w.t.run((ctx) => ctx.db.get(over)))?.status).toBe('retracted');
    }
    expect(await queueRows(w.t)).toEqual([]);
  });
});

describe('who is never told', () => {
  test('a fake person from the dev seed: queued while real, a seed person by the flush — dropped there (D287)', async () => {
    const w = await world();
    const requestId = await activate(w);
    await w.admin.as.mutation(api.corpusRequests.decline, { requestId, note: 'No' });
    expect(await queueRows(w.t)).toHaveLength(1);
    // The flush's own gate, whatever the enqueue saw (`recipientWants`).
    await w.t.run((ctx) => ctx.db.patch(w.asker.id, { clerkUserId: `${SEED_CLERK_PREFIX}asker` }));
    expect(await flushAllDue(w.t)).toEqual([]);
  });

  test('a fake person asking is never queued at all', async () => {
    const w = await world();
    const fake = await person(w.t, `${SEED_CLERK_PREFIX}ada`);
    const requestId = await activate(w, fake.as);
    await w.admin.as.mutation(api.corpusRequests.decline, { requestId, note: 'No' });
    expect(await queueRows(w.t)).toEqual([]);
  });

  test('the toggle off, or absent before the backfill, tells no one; on by default for a new profile', async () => {
    const w = await world();
    const off = await person(w.t, 'off', 'member', { ...PREFS, moderatorDecision: false });
    const requestId = await activate(w, off.as);
    await w.admin.as.mutation(api.corpusRequests.decline, { requestId, note: 'No' });
    expect(await queueRows(w.t)).toEqual([]);
    // A row from before the backfill can no longer be stored (the key is required since B01-5d's
    // narrowing), but the gate stays tolerant: an absent key reads as off.
    const { moderatorDecision: _absent, ...beforeBackfill } = PREFS;
    const stored = (await w.t.run((ctx) => ctx.db.get(off.id))) as Doc<'profiles'>;
    expect(
      recipientWants(
        { ...stored, notificationPrefs: beforeBackfill as Doc<'profiles'>['notificationPrefs'] },
        'moderator_decision',
      ),
    ).toBe(false);
    expect(
      recipientWants(
        { ...stored, notificationPrefs: { ...stored.notificationPrefs, moderatorDecision: true } },
        'moderator_decision',
      ),
    ).toBe(true);

    // Onboarding writes every key from core's defaults (`consent.acceptTerms`, through
    // `lib/profileIdentity`): this one on.
    const fresh = w.t.withIdentity({ subject: 'clerk_fresh' });
    const terms = { termsVersion: TERMS.version, termsHash: TERMS_SHA256 };
    await fresh.mutation(api.consent.openTerms, { ...terms, surface: 'web' });
    await fresh.mutation(api.consent.reachTermsEnd, { ...terms, via: 'inline' });
    await fresh.mutation(api.consent.acceptTerms, {
      ...terms,
      privacyVersion: PRIVACY_NOTICE_VERSION,
      privacyHash: PRIVACY_NOTICE_SHA256,
      surface: 'web',
      account: {
        givenName: 'Fresh',
        familyName: 'Start',
        username: 'fresh',
        dateOfBirth: Date.UTC(1990, 0, 1),
      },
    });
    const profile = await fresh.query(api.profiles.current, {});
    expect(profile?.notificationPrefs.moderatorDecision).toBe(true);
  });

  test('a toggle switched off inside the window drops the queued message at the flush', async () => {
    const w = await world();
    const requestId = await activate(w);
    await w.admin.as.mutation(api.corpusRequests.decline, { requestId, note: 'No' });
    await w.t.run(async (ctx) => {
      const p = await ctx.db.get(w.asker.id);
      await ctx.db.patch(w.asker.id, {
        notificationPrefs: {
          ...(p as Doc<'profiles'>).notificationPrefs,
          moderatorDecision: false,
          supportEmailReceived: false,
        },
      });
    });
    expect(await flushAllDue(w.t)).toEqual([]);
  });

  test('the decider is never told their own decision, and a block on the moderator mutes nothing', async () => {
    const w = await world();
    // The self gate, at the helper every producer goes through: unreachable by a public write today
    // (no staffer decides what they filed, D289), held here in case a path ever reaches it.
    const requestId = await activate(w);
    const told = await w.t.run(async (ctx) => {
      const actionId = await ctx.db.insert('moderationActions', {
        actorId: w.admin.id,
        action: 'decline_request',
        targetType: 'waterBodyRequest',
        targetId: requestId,
        reason: 'No',
        createdAt: NOW,
      });
      return enqueueModeratorDecision(ctx, {
        recipientId: w.admin.id,
        deciderId: w.admin.id,
        trigger: { kind: 'request_decided', requestId, outcome: 'declined', actionId },
      });
    });
    expect(told).toBe(false);
    expect(await queueRows(w.t)).toEqual([]);
    // The asker blocked the moderator: the answer still arrives (the moderator is not the actor).
    await w.t.run((ctx) =>
      ctx.db.insert('blocks', { blockerId: w.asker.id, blockedId: w.admin.id, createdAt: NOW }),
    );
    await w.admin.as.mutation(api.corpusRequests.decline, { requestId, note: 'No' });
    expect(await flushAllDue(w.t)).toHaveLength(1);
  });
});

describe('the stored payload, read back', () => {
  test('only the pairs a writer gives are read; a drawing’s reason never reaches its drawer', () => {
    const read = (p: Record<string, unknown>) => parsePayload('moderator_decision', p);
    expect(
      read({ kind: 'request_decided', about: 'drawn', outcome: 'rejected', note: 'Duplicate' }),
    ).toEqual({ kind: 'request_decided', about: 'drawn', outcome: 'rejected' });
    // A drawing merged into a known body (B01-5d), naming that body.
    expect(
      read({ kind: 'request_decided', about: 'drawn', outcome: 'merged', waterBodyId: 'w' }),
    ).toEqual({ kind: 'request_decided', about: 'drawn', outcome: 'merged', waterBodyId: 'w' });
    expect(
      read({ kind: 'request_decided', about: 'restore', outcome: 'declined', note: 'No' }),
    ).toEqual({ kind: 'request_decided', about: 'restore', outcome: 'declined', note: 'No' });
    // An empty note is no note.
    expect(
      read({ kind: 'request_decided', about: 'admit', outcome: 'declined', note: '' }),
    ).toEqual({ kind: 'request_decided', about: 'admit', outcome: 'declined' });
    for (const bad of [
      { kind: 'request_decided', about: 'drawn', outcome: 'declined' },
      { kind: 'request_decided', about: 'admit', outcome: 'rejected' },
      { kind: 'request_decided', about: 'admit', outcome: 'retracted' },
      { kind: 'request_decided', about: 'admit', outcome: 'merged' },
      { kind: 'request_decided', about: 'photo', outcome: 'approved' },
      { kind: 'request_decided', outcome: 'approved' },
      { kind: 'alert_retracted', accessAlertId: 'a' },
      { kind: 'something_else' },
    ]) {
      expect(read(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(read({ kind: 'alert_retracted', accessAlertId: 'a', waterBodyId: 'b' })).toEqual({
      kind: 'alert_retracted',
      accessAlertId: 'a',
      waterBodyId: 'b',
    });
  });
});

/** A ring of `n` points — about 18 bytes a point as Convex weighs it. */
function ring(n: number): number[][] {
  const pts: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    pts.push([30.5 + 0.4 * Math.cos(a), 0.4 * Math.sin(a)]);
  }
  pts.push(pts[0] as number[]);
  return pts;
}

/**
 * `n` askers each told of a declined admit whose ask carries an outline near the document limit (an
 * admit's catalog polygon, ~860 KiB) — the heaviest row a decision's re-check reads — and `m` people
 * told of a flag verdict (a re-check of one small row), every message due.
 */
async function heavyQueue(t: T, n: number, m: number, order: 'decisions first' | 'flags first') {
  // Six rings of 8,000 points: a deployment caps an array at 8,192 items (`convex-test` doesn't).
  const outline = {
    type: 'Polygon' as const,
    coordinates: Array.from({ length: 6 }, () => ring(8_000)),
  };
  const people: Id<'profiles'>[] = [];
  for (let i = 0; i < n + m; i++) people.push((await person(t, `h${i}`)).id);
  const admin = await person(t, 'deciding-admin', 'admin');
  for (let start = 0; start < n; start += 4) {
    await t.run(async (ctx) => {
      for (const requesterId of people.slice(start, Math.min(start + 4, n))) {
        const decidedAt = Date.now();
        const requestId = await ctx.db.insert('waterBodyRequests', {
          kind: 'admit',
          status: 'declined',
          requesterId,
          coord: { lat: 0, lng: 30.5 },
          candidate: {
            source: '3dhp',
            externalId: 'catalog/heavy',
            name: 'Big Pond',
            featureType: 390,
            cls: 'lakePond',
            polygon: outline as never,
            bbox: { minLat: -0.5, minLng: 30, maxLat: 0.5, maxLng: 31 },
            centroid: { lat: 0, lng: 30.5 },
            surfaceAreaSqM: 5_000_000,
            serviceUrl: 'https://example.invalid/3dhp',
            fetchedAt: NOW,
          },
          candidateExternalId: 'catalog/heavy',
          decidedAt,
          decidedByUserId: admin.id,
          decisionNote: 'Not a pond',
          createdAt: NOW - 10_000,
        });
        const actionId = await ctx.db.insert('moderationActions', {
          actorId: admin.id,
          action: 'decline_request',
          targetType: 'waterBodyRequest',
          targetId: requestId,
          reason: 'Not a pond',
          createdAt: decidedAt,
        });
        await enqueueModeratorDecision(ctx, {
          recipientId: requesterId,
          deciderId: admin.id,
          trigger: { kind: 'request_decided', requestId, outcome: 'declined', actionId },
        });
      }
    });
  }
  await t.run(async (ctx) => {
    for (const flaggerId of people.slice(n)) {
      const flagId = await ctx.db.insert('contentFlags', {
        flaggerId,
        targetType: 'user',
        targetId: admin.id,
        reason: 'spam',
        status: 'dismissed',
        origin: 'user',
        createdAt: NOW,
      });
      await enqueueActorNotification(ctx, {
        recipientId: flaggerId,
        targetId: flagId,
        trigger: { kind: 'flag_resolved', flagId, resolution: 'dismissed' },
      });
    }
    // Every message due, one kind queued before the other.
    let k = 0;
    const later = order === 'decisions first' ? 'flag_resolved' : 'request_decided';
    for (const row of await ctx.db.query('notificationQueue').collect()) {
      await ctx.db.patch(row._id, {
        flushAfter: Date.now() - 100_000 + (row.kind === later ? 50_000 : 0) + k++,
      });
    }
  });
}

/**
 * The flush run as the cron and its own continuations run it — one execution at a time, each its own
 * transaction under Convex's limits — until the queue is empty: how many executions it took, and after
 * which execution each recipient was told.
 */
async function drainFlush(t: T): Promise<{ executions: number; toldAt: Map<string, number> }> {
  const toldAt = new Map<string, number>();
  for (let executions = 1; executions <= 400; executions++) {
    await t.mutation(internal.notifications.flushNotificationQueue, {});
    // Its continuation is this loop's next turn, not the scheduler's.
    await t.run(async (ctx) => {
      for (const job of await ctx.db.system.query('_scheduled_functions').collect()) {
        if (job.name === 'notifications:flushNotificationQueue' && job.state.kind === 'pending') {
          await ctx.scheduler.cancel(job._id);
        }
      }
    });
    for (const n of await t.run((ctx) => ctx.db.query('notifications').collect())) {
      if (!toldAt.has(n.userId)) toldAt.set(n.userId, executions);
    }
    if ((await t.run((ctx) => ctx.db.query('notificationQueue').collect())).length === 0) {
      return { executions, toldAt };
    }
  }
  throw new Error('the flush never drained');
}

describe('the flush under heavy decisions', () => {
  /**
   * These tests' point is the real size (heavy re-checks across a batch boundary), so they keep it
   * and take a limit with 5x headroom over their time under CI's contended run (24.7 s here, CI's
   * runners about 1.5x slower), as the heavy approval tests do.
   */
  const FLUSH_HEAVY_TIMEOUT = 240_000;
  /** Heavy re-checks a batch of 8 MiB holds, each read whole (~940 KiB) past a 2 MiB reserve. */
  const PER_EXECUTION = 6;

  test(
    'heavy re-checks: as many a batch as its bytes hold, never rolled back to one by one; flags behind them told',
    async () => {
      const t = harness();
      // Twelve: two batches of the guard's six, where one at a time (a batch over its limit, rolled
      // back) took three executions of five. The rate is per execution, so it carries to any size:
      // 499 such messages are ceil(499 / 6) = 84 executions at most, each its own transaction.
      const heavy = 12;
      await heavyQueue(t, heavy, heavy, 'decisions first');
      // The flush's batch run exactly as the flush runs it — nested, under its own limits — until the
      // queue is empty: each batch must complete (one over its limit throws, and the flush would roll
      // it back and fall to one row at a time), as many a batch as its bytes hold.
      let batches = 0;
      for (; batches < 10; batches++) {
        const left = await t.run((ctx) => ctx.db.query('notificationQueue').collect());
        if (left.length === 0) break;
        const now = Date.now();
        const out = (await t.run((ctx) =>
          (
            ctx as unknown as {
              runMutation: (f: unknown, a: unknown, o: unknown) => Promise<unknown>;
            }
          ).runMutation(
            internal.notifications.flushBatch,
            { now, cutoff: now },
            {
              transactionLimits: BATCH_LIMITS,
            },
          ),
        )) as { delivered: number };
        expect(out.delivered).toBeGreaterThan(0);
      }
      expect(batches).toBeLessThanOrEqual(Math.ceil(heavy / PER_EXECUTION));
      const told = await t.run((ctx) => ctx.db.query('notifications').collect());
      expect(new Set(told.map((n) => n.userId)).size).toBe(2 * heavy);
      expect(told).toHaveLength(2 * heavy);
    },
    FLUSH_HEAVY_TIMEOUT,
  );

  test(
    'flags due before them are told in the first execution, whatever waits behind',
    async () => {
      const t = harness();
      await heavyQueue(t, 8, 8, 'flags first');
      const { toldAt } = await drainFlush(t);
      const firstTold = [...toldAt.values()].filter((e) => e === 1).length;
      expect(firstTold).toBeGreaterThanOrEqual(8);
    },
    FLUSH_HEAVY_TIMEOUT,
  );
});

describe('what it costs', () => {
  test('the settle re-check reads what the flush charges for it: the decided row and one more', () => {
    const anyId = 'x' as never;
    expect(
      settleReadCost({
        kind: 'request_decided',
        requestId: anyId,
        outcome: 'declined',
        actionId: anyId,
      }),
    ).toBe(2);
    expect(settleReadCost({ kind: 'alert_retracted', accessAlertId: anyId, actionId: anyId })).toBe(
      2,
    );
    // A flag, its member's stamp, and whether that decision is undone as things are now, for each flag of it.
    const flag = { kind: 'flag_resolved', flagId: anyId, resolution: 'actioned' } as const;
    expect(settleReadCost(flag)).toBe(7);
    expect(settleReadCost({ ...flag, others: [{ flagId: anyId, resolution: 'dismissed' }] })).toBe(
      13,
    );
  });

  test('a decline’s drain, every asker wanting the message: each further sibling within its budget', async () => {
    const t = harness();
    await person(t, 'admin', 'admin');
    const lakeId = await lake(t, 'osm/A', 0);
    const askers: Id<'profiles'>[] = [];
    for (let i = 0; i < 30; i++) askers.push((await person(t, `q${i}`)).id);
    const few = await bayAsks(t, lakeId, askers.slice(0, 10), 'Cove');
    const many = await bayAsks(t, lakeId, askers, 'North Bay');
    await settle();
    const decline = (requestId: Id<'waterBodyRequests'> | undefined) =>
      measured(t, { requestId, note: 'No' });
    const small = await decline(few[0]);
    const large = await decline(many[0]);
    const each = {
      documentsRead: (large.documentsRead - small.documentsRead) / 20,
      databaseQueries: (large.databaseQueries - small.databaseQueries) / 20,
    };
    const row = await t.run((ctx) => ctx.db.get(many[1] as Id<'waterBodyRequests'>));
    const budget = Object.fromEntries(
      AXES.map((k) => [k, siblingCost(row as Doc<'waterBodyRequests'>)[k] + RECONCILE_COST[k]]),
    ) as TxCost;
    expect(each.documentsRead).toBeLessThanOrEqual(budget.documentsRead);
    expect(each.databaseQueries).toBeLessThanOrEqual(budget.databaseQueries);
    // Every one of them queued: the measure includes the enqueue it is meant to price.
    expect(await queueRows(t)).toHaveLength(40);
  });
});

/** `askers.length` bay asks by one name on one lake, each filed into the Inbox — one question. */
async function bayAsks(
  t: T,
  lakeId: Id<'waterBodies'>,
  askers: Id<'profiles'>[],
  name = 'North Bay',
): Promise<Id<'waterBodyRequests'>[]> {
  const ids: Id<'waterBodyRequests'>[] = [];
  for (let start = 0; start < askers.length; start += 50) {
    ids.push(
      ...(await t.run(async (ctx) => {
        const out: Id<'waterBodyRequests'>[] = [];
        for (let i = start; i < Math.min(start + 50, askers.length); i++) {
          const id = await ctx.db.insert('waterBodyRequests', {
            kind: 'name_bay',
            status: 'open',
            requesterId: askers[i] as Id<'profiles'>,
            coord: { lat: 0.2, lng: 0.2 },
            waterBodyId: lakeId,
            name,
            nameKey: requestNameKeyFor('name_bay', name),
            createdAt: NOW - 1000 + i,
          });
          await fileMember(ctx, requestSource(id));
          out.push(id);
        }
        return out;
      })),
    );
  }
  return ids;
}

/** A decline in a transaction of its own, under limits no decision reaches, and what it read. */
async function measured(
  t: T,
  args: Record<string, unknown>,
): Promise<{ documentsRead: number; databaseQueries: number }> {
  return t.withIdentity({ subject: 'admin' }).run(async (ctx) => {
    const before = await ctx.meta.getTransactionMetrics();
    await (
      ctx as unknown as { runMutation: (f: unknown, a: unknown, o: unknown) => Promise<unknown> }
    ).runMutation(api.corpusRequests.decline, args, {
      transactionLimits: {
        bytesRead: 1 << 30,
        documentsRead: 10_000_000,
        databaseQueries: 1_000_000,
        documentsWritten: 1_000_000,
      },
    });
    const after = await ctx.meta.getTransactionMetrics();
    return {
      documentsRead: before.documentsRead.remaining - after.documentsRead.remaining,
      databaseQueries: before.databaseQueries.remaining - after.databaseQueries.remaining,
    };
  });
}
