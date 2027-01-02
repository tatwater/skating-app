/**
 * **The heavy-rows matrix** (B01-5, PR #170): every source row the Inbox touches made as large as the
 * schema and its writers allow — an admit ask carrying a catalog polygon near the document limit, a
 * drawn body with an outline near it, a flag with its longest note, a ticket with its longest body —
 * and every Inbox read, write and undo run against them under Convex's real limits (the harness
 * enforces them on every transaction). Each must end in exactly one of three ways: it **completes**,
 * it answers **honestly capped or pending**, or it **refuses with a sentence**. Never a throw past a
 * limit, never a page that can't advance.
 *
 * Heavy rows stress by count × size against the 16 MiB read limit, so their counts here (20 asks of
 * ~900 KiB, 18 MiB together) already pass it at a fraction of the member bound; the member bound's
 * own arithmetic, at 500, is asserted beside the closers' costs (`inboxBatch.test.ts`) and the undos'
 * reservations (`undoOfferVsRun.test.ts`).
 */

import { requestNameKeyFor } from '@skating/core';
import { makeFunctionReference } from 'convex/server';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { fileMember, flagSource, requestSource, ticketSource } from './lib/inboxItems';
import { ALONGSIDE_UNCHECKED } from './lib/inboxRules';
import schema from './schema';

// A test that stubs the sender's variables (placeholders) never leaves them for the next.
afterEach(() => {
  vi.unstubAllEnvs();
});

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.now();

const PREFS = {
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
  // On, so every decision here also queues its askers' messages (D285): the heavy paths carry them.
  moderatorDecision: true,
  supportEmailReceived: false,
};

/** A ring of `n` points around (0.5, 0.5) — about 18 bytes a point as Convex weighs it. */
function ring(n: number): number[][] {
  const pts: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    pts.push([0.5 + 0.4 * Math.cos(a), 0.5 + 0.4 * Math.sin(a)]);
  }
  pts.push(pts[0] as number[]);
  return pts;
}
/**
 * About 900 KiB, near the 1 MiB document limit with room for the row: the catalog's name for the
 * water, which the resolver copies uncapped (a polygon of the same weight reads the same against the
 * limits, and costs the test far more to build).
 */
const HEAVY_NAME = 'W'.repeat(900 * 1024);
const SQUARE = { type: 'Polygon' as const, coordinates: [ring(4)] };
/**
 * An outline near the document limit (~860 KiB) as a deployment can store it: six rings of 8,000
 * points, since a deployment caps an array at 8,192 items (`convex-test` doesn't).
 */
const HEAVY_OUTLINE = {
  type: 'Polygon' as const,
  coordinates: Array.from({ length: 6 }, () => ring(8_000)),
};

/** A note at its cap, in four-byte characters (the writer counts characters). */
const maxText = (chars: number) => '\u{1F9CA}'.repeat(chars);
/**
 * Text exactly at a length cap (`.length` counts UTF-16 units) and as heavy as one can be: a
 * three-byte character per unit (an emoji is two units of two bytes each).
 */
const capText = (units: number) => '\u6c34'.repeat(units);

type Outcome = { kind: 'completed' } | { kind: 'capped' } | { kind: 'refused'; why: string };

/** Run `op`; a `ConvexError` is a refusal with its sentence; anything else thrown fails the test. */
async function outcomeOf(op: () => Promise<unknown>): Promise<Outcome> {
  try {
    const out = await op();
    const o = out as { capped?: boolean; pending?: boolean; filedCapped?: boolean } | null;
    return o && (o.capped === true || o.filedCapped === true || o.pending === true)
      ? { kind: 'capped' }
      : { kind: 'completed' };
  } catch (err) {
    const data = (err as { data?: unknown }).data;
    if (typeof data === 'string' && data.length > 0) return { kind: 'refused', why: data };
    // A refusal that carries a code beside its sentence (the merge's `tooBig`, B01-5d R10-D).
    const message = (data as { message?: unknown } | null)?.message;
    if (typeof message === 'string' && message.length > 0) return { kind: 'refused', why: message };
    throw err;
  }
}

async function person(t: T, subject: string, role: 'member' | 'moderator' | 'admin' = 'member') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Test-Person`,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active',
      createdAt: 1,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

/**
 * `n` admit asks for one catalog feature, each carrying the heavy name (or, given `polygon`, a heavy
 * outline under an ordinary name — the weight an approval can admit), each filed.
 */
async function heavyAdmits(
  t: T,
  askers: Id<'profiles'>[],
  externalId: string,
  heavy: { polygon?: { type: 'Polygon'; coordinates: number[][][] } } = {},
) {
  const ids: Id<'waterBodyRequests'>[] = [];
  // A few a transaction: each is ~900 KiB, and a transaction writes at most 16 MiB.
  for (let start = 0; start < askers.length; start += 4) {
    ids.push(
      ...(await t.run(async (ctx) => {
        const out: Id<'waterBodyRequests'>[] = [];
        for (const requesterId of askers.slice(start, start + 4)) {
          const id = await ctx.db.insert('waterBodyRequests', {
            kind: 'admit',
            status: 'open',
            requesterId,
            coord: { lat: 0.5, lng: 0.5 },
            note: maxText(280),
            candidate: {
              source: '3dhp',
              externalId,
              name: heavy.polygon ? 'Big Pond' : HEAVY_NAME,
              featureType: 390,
              cls: 'lakePond',
              polygon: (heavy.polygon ?? SQUARE) as never,
              bbox: { minLat: 0.1, minLng: 0.1, maxLat: 0.9, maxLng: 0.9 },
              centroid: { lat: 0.5, lng: 0.5 },
              surfaceAreaSqM: 5_000_000,
              serviceUrl: 'https://example.invalid/3dhp',
              fetchedAt: NOW - 1000,
            },
            candidateExternalId: externalId,
            resolvedAt: NOW - 1000,
            createdAt: NOW - 10_000,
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

/** The world: staff, people, a lake, and heavy rows of every kind the Inbox holds. */
async function heavyWorld() {
  const t = harness();
  const mod = await person(t, 'mod', 'moderator');
  const admin = await person(t, 'admin', 'admin');
  const people: Id<'profiles'>[] = [];
  for (let i = 0; i < 20; i++) people.push((await person(t, `p${i}`)).id);
  const lake = await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Pond',
      searchText: 'Pond',
      type: 'lakePond',
      source: 'osm',
      dedupStatus: 'clean',
      polygon: SQUARE,
      centroid: { lat: 0.5, lng: 0.5 },
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      createdAt: NOW,
    } as never),
  );
  // Twenty people asking for one big lake the catalog knows — 18 MiB of asks.
  const asks = await heavyAdmits(t, people, 'catalog/big');
  // The moderator's own heavy asks, for other water.
  for (let i = 0; i < 6; i++) await heavyAdmits(t, [mod.id], `catalog/mine${i}`);
  await new Promise((resolve) => setTimeout(resolve, 25));
  return { t, mod, admin, people, lake, asks };
}

/**
 * The heavy approval tests' timeout: their point is the real size, so they keep it, with 5x headroom
 * over their time when every package's suite runs at once (CI's `pnpm test`, measured ~6x their time
 * alone): about 8 s alone, 48 s contended — 53 s under the range-counting harness.
 */
const HEAVY_TIMEOUT = 300_000;

/** Every continuation a decision or undo scheduled, run to its end — each its own execution. */
async function drainAll(t: T) {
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
  'inboxWrites:closeFlagsRest',
  'inboxWrites:closeTakedownFlags',
  'inboxWrites:reopenRequestsRest',
  'inboxWrites:closeRequestsRest',
  'inboxWrites:reopenFlagsRest',
]);

/** The Inbox ready: the backfill done, nothing owed. */
const markReady = (t: T) =>
  t.run((ctx) =>
    ctx.db.insert('inboxJobRuns', {
      job: 'backfill',
      phase: 'done',
      cursor: null,
      done: true,
      startedAt: 1,
      updatedAt: 1,
    }),
  );

/** Every Inbox read a staffer makes, for `ref`'s item and its lane. */
const READS = (w: { mod: { as: ReturnType<T['withIdentity']> } }, ref: string, lane: string) => ({
  item: () => w.mod.as.query(api.inbox.item, { ref }),
  itemMap: () => w.mod.as.query(api.inbox.itemMap, { ref }),
  listLane: () => w.mod.as.query(api.inbox.listPage, { lane: lane as never, pageSize: 100 }),
  listAll: () => w.mod.as.query(api.inbox.listPage, { lane: 'all', pageSize: 100 }),
  lanes: () => w.mod.as.query(api.inbox.lanes, { dayStart: NOW - 3_600_000 }),
  today: () => w.mod.as.query(api.inbox.today, { dayStart: NOW - 3_600_000 }),
  tail: () => w.mod.as.query(api.inbox.tail, { lane: lane as never }),
  overview: () => w.mod.as.query(api.console.overview, {}),
});

/** Each named operation's outcome; any non-refusal throw fails the test with its name. */
async function matrix(ops: Record<string, () => Promise<unknown>>) {
  const out: Record<string, Outcome['kind']> = {};
  for (const [name, op] of Object.entries(ops)) {
    try {
      out[name] = (await outcomeOf(op)).kind;
    } catch (err) {
      throw new Error(`${name} threw: ${(err as Error).message}`);
    }
  }
  return out;
}

/** Each heavy ask's status, one per transaction: twenty of them weigh more than one may read. */
const statusesOf = async (t: T, ids: Id<'waterBodyRequests'>[]) => {
  const out: string[] = [];
  for (const id of ids) out.push((await t.run((ctx) => ctx.db.get(id)))?.status ?? 'gone');
  return out;
};

describe.each(['pending', 'ready'] as const)(
  'heavy rows: an admit question twenty asks deep, each near the document limit — the Inbox %s',
  (mode) => {
    test('every read answers; the decision, its undo and the undo of that each complete', async () => {
      const w = await heavyWorld();
      if (mode === 'ready') await markReady(w.t);
      const ref = `request:${w.asks[0]}`;
      const reads = await matrix(READS(w, ref, 'requests'));
      expect(Object.values(reads).every((k) => k !== 'refused')).toBe(true);
      // The moderator's own heavy asks never stop the item opening: its levers say what they can.
      const view = await w.mod.as.query(api.inbox.item, { ref });
      expect(view.item).not.toBeNull();
      const can = (view.item as { can: Record<string, string | null> }).can;
      // Ready, the check reads the moderator's member rows (a few hundred bytes each) and answers;
      // pending, it reads their asks one at a time and, when they don't fit, refuses plainly.
      const expected = mode === 'ready' ? null : ALONGSIDE_UNCHECKED;
      expect({ approve: can.approve, decline: can.decline }).toEqual({
        approve: expected,
        decline: expected,
      });
      // The decision: every one of the twenty closes, page by page.
      const first = w.asks[0] as Id<'waterBodyRequests'>;
      expect(
        (
          await outcomeOf(() =>
            w.admin.as.mutation(api.corpusRequests.decline, { requestId: first, note: 'No' }),
          )
        ).kind,
      ).toBe('completed');
      await drainAll(w.t);
      expect(new Set(await statusesOf(w.t, w.asks))).toEqual(new Set(['declined']));
      // Its undo: every one reopens, page by page.
      const decision = await w.t.run(async (ctx) =>
        (await ctx.db.query('moderationActions').collect()).find(
          (r) => r.action === 'decline_request' && r.targetId === first,
        ),
      );
      expect(
        (
          await outcomeOf(() =>
            w.admin.as.mutation(api.undo.run, {
              actionId: decision?._id as Id<'moderationActions'>,
              reason: 'Undone',
            }),
          )
        ).kind,
      ).toBe('completed');
      await drainAll(w.t);
      expect(new Set(await statusesOf(w.t, w.asks))).toEqual(new Set(['open']));
      // A landmark question beside it (its drain pages by cursor: one paginate per execution).
      const landmark = await w.t.run(async (ctx) => {
        const ids: Id<'waterBodyRequests'>[] = [];
        for (const requesterId of w.people.slice(0, 2)) {
          const id = await ctx.db.insert('waterBodyRequests', {
            kind: 'name_landmark',
            status: 'open',
            requesterId,
            coord: { lat: 0.5, lng: 0.5 },
            waterBodyId: w.lake,
            name: 'Long Point',
            nameKey: requestNameKeyFor('name_landmark', 'Long Point'),
            createdAt: NOW - 1000,
          });
          await fileMember(ctx, requestSource(id));
          ids.push(id);
        }
        return ids;
      });
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(
        (
          await outcomeOf(() =>
            w.admin.as.mutation(api.corpusRequests.decline, {
              requestId: landmark[0] as Id<'waterBodyRequests'>,
              note: 'No',
            }),
          )
        ).kind,
      ).toBe('completed');
      await drainAll(w.t);
      expect(await statusesOf(w.t, landmark)).toEqual(['declined', 'declined']);
      // The undo of that: every one declined again.
      const reopen = await w.t.run(async (ctx) =>
        (await ctx.db.query('moderationActions').collect()).find(
          (r) => r.action === 'reopen_request',
        ),
      );
      expect(
        (
          await outcomeOf(() =>
            w.admin.as.mutation(api.undo.run, {
              actionId: reopen?._id as Id<'moderationActions'>,
              reason: 'Again',
            }),
          )
        ).kind,
      ).toBe('completed');
      await drainAll(w.t);
      expect(new Set(await statusesOf(w.t, w.asks))).toEqual(new Set(['declined']));
    });
  },
);

describe.each(['pending', 'ready'] as const)(
  'heavy rows: approving a heavy admit question — the Inbox %s',
  (mode) => {
    test(
      'a heavy name refuses with its sentence; a heavy outline’s approval completes, every asker told once',
      async () => {
        // Its own small world: staff, five people, one ask carrying the heavy name and four carrying
        // the heavy outline — the fewest that page at the real limit (an approval's own reads take
        // about 7 MiB of it, and a page plans each sibling at its worst: two a page here). Its point is
        // the real size, so it keeps the real limits and a timeout with 5x headroom over its time when
        // every package's suite runs at once (CI's `pnpm test`), rather than a smaller stand-in.
        const t = harness();
        const admin = await person(t, 'admin', 'admin');
        const people: Id<'profiles'>[] = [];
        for (let i = 0; i < 5; i++) people.push((await person(t, `p${i}`)).id);
        const w = { t, admin };
        if (mode === 'ready') await markReady(w.t);
        // The name near the document limit is past the corpus's name cap: an honest refusal, nothing
        // written, the ask still open.
        const named = await heavyAdmits(w.t, people.slice(0, 1), 'catalog/big');
        expect(
          await outcomeOf(() =>
            w.admin.as.mutation(api.corpusRequests.approve, {
              requestId: named[0] as Id<'waterBodyRequests'>,
            }),
          ),
        ).toEqual({
          kind: 'refused',
          why: 'The catalog’s name for this water is 921600 characters; keep it to 200. Decline this, or name it from the lake editor.',
        });
        expect(await statusesOf(w.t, named)).toEqual(['open']);
        // The outline near the limit is admitted: four asks of it, each ~860 KiB in six rings of 8,000
        // points (a deployment caps an array at 8,192), for other water.
        const askers = people.slice(1);
        const asks = await heavyAdmits(w.t, askers, 'catalog/outline', { polygon: HEAVY_OUTLINE });
        await new Promise((resolve) => setTimeout(resolve, 25));
        const first = asks[0] as Id<'waterBodyRequests'>;
        let answer: { actionId: Id<'moderationActions'>; undoable: boolean } | undefined;
        const approve = await matrix({
          approve: async () => {
            answer = await w.admin.as.mutation(api.corpusRequests.approve, { requestId: first });
            return answer;
          },
        });
        expect(approve).toEqual({ approve: 'completed' });
        // Its answer, computed after its first page filled the transaction: its own row, undoable.
        expect(answer?.undoable).toBe(true);
        expect(
          (await w.t.run((ctx) => ctx.db.get(answer?.actionId as Id<'moderationActions'>)))
            ?.targetId,
        ).toBe(first);
        // The harness may have started a page on its own timer: let it end, then run the rest.
        await w.t.finishInProgressScheduledFunctions();
        await drainAll(w.t);
        // It paged: the drain scheduled pages past the first, whoever ran them.
        const pages = await w.t.run(
          async (ctx) =>
            (await ctx.db.system.query('_scheduled_functions').collect()).filter(
              (j) => j.name === 'corpusRequests:closeSiblings',
            ).length,
        );
        expect(pages).toBeGreaterThan(0);
        expect(new Set(await statusesOf(w.t, asks))).toEqual(new Set(['approved']));
        // One body for the twenty, named on every ask the approval closed.
        const admitted = new Set<string>();
        for (const id of asks) {
          const ask = await w.t.run((ctx) => ctx.db.get(id));
          admitted.add(String(ask?.admittedWaterBodyId));
        }
        expect(admitted.size).toBe(1);
        // Every asker's message queued once, by the drain's every page.
        const queued = await w.t.run((ctx) => ctx.db.query('notificationQueue').collect());
        expect(
          queued
            .filter((r) => r.kind === 'request_decided')
            .map((r) => r.userId)
            .sort(),
        ).toEqual([...askers].sort());
        // And delivered: each message's re-check reads its ask whole (~860 KiB), so a batch of them
        // passes the flush's batch limit and it delivers them one at a time — every one, once.
        for (let pass = 0; pass < 30; pass++) {
          const due = await w.t.run((ctx) => ctx.db.query('notificationQueue').collect());
          if (due.length === 0) break;
          await w.t.run(async (ctx) => {
            for (const r of due) await ctx.db.patch(r._id, { flushAfter: Date.now() - 1 });
          });
          await w.t.mutation(internal.notifications.flushNotificationQueue, {});
        }
        const told = await w.t.run((ctx) => ctx.db.query('notifications').collect());
        expect(told.map((n) => n.userId).sort()).toEqual([...askers].sort());
        // Four outlines near the limit, written, approved across pages and delivered.
      },
      HEAVY_TIMEOUT,
    );
  },
);

describe('heavy rows: undoing a heavy admit’s approval', () => {
  test(
    'the approval of four outlines near the limit is undone page by page: every ask open again',
    async () => {
      // Four asks, at the real limit: each ask reopened is budgeted at its worst (read whole, read
      // again, written back), so even four page.
      const t = harness();
      const admin = await person(t, 'admin', 'admin');
      const askers: Id<'profiles'>[] = [];
      for (let i = 0; i < 4; i++) askers.push((await person(t, `p${i}`)).id);
      const w = { t, admin };
      await markReady(w.t);
      const asks = await heavyAdmits(w.t, askers, 'catalog/outline', { polygon: HEAVY_OUTLINE });
      await new Promise((resolve) => setTimeout(resolve, 25));
      const first = asks[0] as Id<'waterBodyRequests'>;
      await w.admin.as.mutation(api.corpusRequests.approve, { requestId: first });
      await w.t.finishInProgressScheduledFunctions();
      await drainAll(w.t);
      expect(new Set(await statusesOf(w.t, asks))).toEqual(new Set(['approved']));
      // Its undo completes, page by page: every ask open again.
      const decision = await w.t.run(async (ctx) =>
        (await ctx.db.query('moderationActions').collect()).find(
          (r) => r.action === 'approve_request' && r.targetId === first,
        ),
      );
      expect(
        (
          await outcomeOf(() =>
            w.admin.as.mutation(api.undo.run, {
              actionId: decision?._id as Id<'moderationActions'>,
              reason: 'Undone',
            }),
          )
        ).kind,
      ).toBe('completed');
      await w.t.finishInProgressScheduledFunctions();
      await drainAll(w.t);
      expect(new Set(await statusesOf(w.t, asks))).toEqual(new Set(['open']));
      // It paged: the reopen scheduled a page past its first, whoever ran it.
      const pages = await w.t.run(
        async (ctx) =>
          (await ctx.db.system.query('_scheduled_functions').collect()).filter(
            (j) => j.name === 'inboxWrites:reopenRequestsRest',
          ).length,
      );
      expect(pages).toBeGreaterThan(0);
    },
    HEAVY_TIMEOUT,
  );
});

/** `n` flags on one target, each with its longest note, each filed. */
async function heavyFlags(
  t: T,
  flaggers: Id<'profiles'>[],
  target: { targetType: Doc<'contentFlags'>['targetType']; targetId: string },
  reason: Doc<'contentFlags'>['reason'],
  subjectUserId?: Id<'profiles'>,
) {
  return t.run(async (ctx) => {
    const out: Id<'contentFlags'>[] = [];
    for (const flaggerId of flaggers) {
      const id = await ctx.db.insert('contentFlags', {
        flaggerId,
        ...target,
        reason,
        status: 'open',
        origin: 'user',
        note: maxText(1000),
        ...(subjectUserId ? { subjectUserId } : {}),
        createdAt: NOW - 10_000,
      });
      await fileMember(ctx, flagSource(id));
      out.push(id);
    }
    return out;
  });
}

describe('heavy rows: flags with their longest notes, tickets with their longest bodies', () => {
  test('every flag read answers; dismissal, takedown and ruling, each undone, complete', async () => {
    const w = await heavyWorld();
    await markReady(w.t);
    const author = w.people[0] as Id<'profiles'>;
    const report = await w.t.run((ctx) =>
      ctx.db.insert('reports', {
        authorId: author,
        waterBodyId: w.lake,
        point: { lat: 0.5, lng: 0.5 },
        skateEndTime: NOW - 3_600_000,
        reportTime: NOW - 3_600_000,
        source: 'native',
        iceTypes: [],
        surfaceTags: [],
        photoIds: [],
        notes: maxText(2000),
        moderationStatus: 'visible',
        hazardIdsCreated: [],
        createdAt: NOW - 3_600_000,
        updatedAt: NOW - 3_600_000,
      }),
    );
    const flaggers = w.people.slice(1);
    const flags = await heavyFlags(
      w.t,
      flaggers,
      { targetType: 'report', targetId: report },
      'spam',
      author,
    );
    await heavyFlags(
      w.t,
      flaggers,
      { targetType: 'waterbody', targetId: w.lake },
      'no_public_access',
    );
    const itemOf = (flag: Id<'contentFlags'> | undefined) =>
      w.t.run(async (ctx) => {
        const m = await ctx.db
          .query('inboxItemMembers')
          .withIndex('by_source', (q) =>
            q.eq('sourceTable', 'contentFlags').eq('sourceId', flag as string),
          )
          .first();
        return m?.itemId as Id<'inboxItems'>;
      });
    const itemId = await itemOf(flags[0]);
    const reads = await matrix(READS(w, itemId, 'contentFlags'));
    expect(Object.values(reads).every((k) => k !== 'refused')).toBe(true);
    const access = await w.t.run(
      async (ctx) =>
        (await ctx.db.query('inboxItems').collect()).find((i) => i.kind === 'access')?._id,
    );
    const undo = (actionId: unknown) =>
      w.admin.as.mutation(api.undo.run, {
        actionId: actionId as Id<'moderationActions'>,
        reason: 'Undone',
      });
    const steps = await matrix({
      dismiss: async () => {
        const out = await w.admin.as.mutation(api.inboxWrites.dismissFlags, { itemId });
        await drainAll(w.t);
        await undo(out.actionId);
      },
      takeDown: async () => {
        const out = await w.admin.as.mutation(api.inboxWrites.takeDown, {
          itemId,
          status: 'hidden',
          reason: 'Checked',
        });
        await drainAll(w.t);
        await undo(out.actionId);
      },
      rule: async () => {
        const out = await w.admin.as.mutation(api.inboxWrites.ruleAccess, {
          itemId: access as Id<'inboxItems'>,
          verdict: 'none',
          reason: 'Posted',
        });
        await drainAll(w.t);
        await undo(out.actionId);
      },
    });
    expect(steps).toEqual({ dismiss: 'completed', takeDown: 'completed', rule: 'completed' });
    const open = await w.t.run(
      async (ctx) =>
        (await ctx.db.query('contentFlags').collect()).filter((f) => f.status === 'open').length,
    );
    expect(open).toBe(2 * flaggers.length);
  });

  test('a photo at its caption cap, on a report of hundreds, flagged at the longest notes (B01-5e)', async () => {
    const w = await heavyWorld();
    await markReady(w.t);
    const author = w.people[0] as Id<'profiles'>;
    const { photo } = await w.t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob(['full']));
      const thumbStorageId = await ctx.storage.store(new Blob(['thumb']));
      const ids: Id<'photos'>[] = [];
      for (let i = 0; i < 300; i++) {
        ids.push(
          await ctx.db.insert('photos', {
            moderationStatus: 'visible' as const,
            storageId,
            thumbStorageId,
            uploaderId: author,
            caption: maxText(500),
            placeOnMap: false,
            createdAt: NOW - i,
            ...(i % 3 === 0 ? {} : { moderationStatus: 'hidden' as const }),
          }),
        );
      }
      const reportId = await ctx.db.insert('reports', {
        authorId: author,
        waterBodyId: w.lake,
        point: { lat: 0.5, lng: 0.5 },
        skateEndTime: NOW - 3_600_000,
        reportTime: NOW - 3_600_000,
        source: 'native',
        iceTypes: [],
        surfaceTags: [],
        photoIds: ids,
        notes: maxText(2000),
        moderationStatus: 'visible',
        hazardIdsCreated: [],
        createdAt: NOW - 3_600_000,
        updatedAt: NOW - 3_600_000,
      });
      for (const id of ids) await ctx.db.patch(id, { reportId });
      return { photo: ids[0] as Id<'photos'> };
    });
    const flags = await heavyFlags(
      w.t,
      w.people.slice(1),
      { targetType: 'photo', targetId: photo },
      'inappropriate',
      author,
    );
    const itemId = await w.t.run(async (ctx) => {
      const m = await ctx.db
        .query('inboxItemMembers')
        .withIndex('by_source', (q) =>
          q.eq('sourceTable', 'contentFlags').eq('sourceId', flags[0] as string),
        )
        .first();
      return m?.itemId as Id<'inboxItems'>;
    });
    const reads = await matrix(READS(w, itemId, 'contentFlags'));
    expect(Object.values(reads).every((k) => k !== 'refused')).toBe(true);
    const undo = (actionId: unknown) =>
      w.admin.as.mutation(api.undo.run, {
        actionId: actionId as Id<'moderationActions'>,
        reason: 'Undone',
      });
    const steps = await matrix({
      takeDown: async () => {
        const out = await w.admin.as.mutation(api.inboxWrites.takeDown, {
          itemId,
          status: 'removed',
          reason: 'Checked',
        });
        await drainAll(w.t);
        await undo(out.actionId);
      },
      dismiss: async () => {
        const out = await w.admin.as.mutation(api.inboxWrites.dismissFlags, { itemId });
        await drainAll(w.t);
        await undo(out.actionId);
      },
    });
    expect(steps).toEqual({ takeDown: 'completed', dismiss: 'completed' });
  });

  test('tickets with their longest bodies: Support reads answer, a resolve completes', async () => {
    const w = await heavyWorld();
    const tickets = await w.t.run(async (ctx) => {
      const out: Id<'supportTickets'>[] = [];
      for (const userId of w.people) {
        const id = await ctx.db.insert('supportTickets', {
          userId,
          category: 'bug',
          body: maxText(5_000),
          status: 'open',
          createdAt: NOW - 10_000,
        });
        await fileMember(ctx, ticketSource(id));
        out.push(id);
      }
      return out;
    });
    const reads = await matrix({
      list: () => w.admin.as.query(api.inbox.listPage, { lane: 'support', pageSize: 100 }),
      item: () => w.admin.as.query(api.inbox.item, { ref: `ticket:${tickets[0]}` }),
      resolve: () =>
        w.admin.as.mutation(api.support.resolve, { ticketId: tickets[0] as Id<'supportTickets'> }),
    });
    expect(Object.values(reads).every((k) => k !== 'refused')).toBe(true);
  });

  test('a ticket with a thread at its longest (B01-5f): the item answers; note, reply, resolve and reopen, each undone, complete', async () => {
    const w = await heavyWorld();
    await markReady(w.t);
    const filer = w.people[0] as Id<'profiles'>;
    const ticketId = await w.t.run(async (ctx) => {
      const id = await ctx.db.insert('supportTickets', {
        userId: filer,
        category: 'account',
        body: maxText(5_000),
        status: 'open',
        createdAt: NOW - 10_000,
      });
      await fileMember(ctx, ticketSource(id));
      // 240 messages at the reply cap (3 bytes a character, the heaviest a length cap allows), by every staffer and person in the world as authors.
      const authors = [w.admin.id, w.mod.id, ...w.people];
      for (let i = 0; i < 240; i++) {
        await ctx.db.insert('supportMessages', {
          ticketId: id,
          kind: i % 3 ? 'note' : 'reply',
          authorId: authors[i % authors.length] as Id<'profiles'>,
          body: capText(5_000),
          createdAt: NOW - 9_000 + i,
          ...(i % 3 ? {} : { status: 'sent' as const, sendAfter: NOW, sentAt: NOW }),
        });
      }
      return id;
    });
    // The filer's open flags at their longest notes, for *Related* and the person's block.
    await heavyFlags(
      w.t,
      w.people.slice(1),
      { targetType: 'user', targetId: filer },
      'spam',
      filer,
    );
    const reads = await matrix({
      item: () => w.admin.as.query(api.inbox.item, { ref: `ticket:${ticketId}` }),
      list: () => w.admin.as.query(api.inbox.listPage, { lane: 'support', pageSize: 100 }),
      map: () => w.admin.as.query(api.inbox.itemMap, { ref: `ticket:${ticketId}` }),
    });
    expect(reads).toEqual({ item: 'completed', list: 'completed', map: 'completed' });
    const undo = (actionId: Id<'moderationActions'>) =>
      w.admin.as.mutation(api.undo.run, { actionId });
    // A deployment that can send (placeholders, never a real key): the reply settles, so its cancel
    // is the undo under test — on one that can't, it is stored failed and has none.
    vi.stubEnv('RESEND_API_KEY', 're_test_placeholder');
    vi.stubEnv('SUPPORT_FROM_EMAIL', 'support@example.test');
    const steps = await matrix({
      note: async () =>
        undo(
          (await w.admin.as.mutation(api.support.addNote, { ticketId, body: capText(2_000) }))
            .actionId,
        ),
      reply: async () =>
        undo(
          (await w.admin.as.mutation(api.support.reply, { ticketId, body: capText(5_000) }))
            .actionId,
        ),
      resolve: async () =>
        undo((await w.admin.as.mutation(api.support.resolve, { ticketId })).actionId),
      reopen: async () => {
        await w.admin.as.mutation(api.support.resolve, { ticketId });
        await undo((await w.admin.as.mutation(api.support.reopen, { ticketId })).actionId);
      },
    });
    expect(steps).toEqual({
      note: 'completed',
      reply: 'completed',
      resolve: 'completed',
      reopen: 'completed',
    });
    const after = await w.admin.as.query(api.inbox.item, { ref: `ticket:${ticketId}` });
    if (after.item?.kind !== 'ticket') throw new Error('not a ticket');
    expect(after.item.messagesCut).toBe(true);
    expect(after.item.messages.at(-1)?.reply?.status).toBe('canceled');
  });
});

describe('heavy rows: drawn bodies with outlines near the document limit', () => {
  test('every read answers; an approval, its undo and a rejection complete', async () => {
    const w = await heavyWorld();
    await markReady(w.t);
    // Three rings of 8,000 points (a deployment caps an array at 8,192): ~430 KiB, as before.
    const outline = {
      type: 'Polygon' as const,
      coordinates: Array.from({ length: 3 }, () => ring(8_000)),
    };
    const drawn: Id<'waterBodies'>[] = [];
    for (const [i, by] of w.people.slice(0, 3).entries()) {
      drawn.push(
        await w.t.run(async (ctx) => {
          const id = (await ctx.db.insert('waterBodies', {
            name: `Drawn ${i}`,
            searchText: `Drawn ${i}`,
            type: 'lakePond',
            source: 'user',
            dedupStatus: 'clean',
            reviewStatus: 'pending',
            createdByUserId: by,
            polygon: outline,
            centroid: { lat: 0.5, lng: 0.5 },
            bbox: { minLat: 0.1, minLng: 0.1, maxLat: 0.9, maxLng: 0.9 },
            createdAt: NOW - 1000,
          } as never)) as Id<'waterBodies'>;
          const { bodySource } = await import('./lib/inboxItems');
          await fileMember(ctx, bodySource(id));
          return id;
        }),
      );
    }
    const reads = await matrix(READS(w, `body:${drawn[0]}`, 'drawnBodies'));
    expect(Object.values(reads).every((k) => k !== 'refused')).toBe(true);
    const steps = await matrix({
      approve: () =>
        w.admin.as.mutation(api.waterBodies.approve, {
          waterBodyId: drawn[0] as Id<'waterBodies'>,
        }),
      undoApproval: async () => {
        const row = await w.t.run(async (ctx) =>
          (await ctx.db.query('moderationActions').collect()).find(
            (r) => r.action === 'approve_waterbody',
          ),
        );
        return w.admin.as.mutation(api.undo.run, {
          actionId: row?._id as Id<'moderationActions'>,
          reason: 'Undone',
        });
      },
      reject: () =>
        w.admin.as.mutation(api.waterBodies.reject, { waterBodyId: drawn[1] as Id<'waterBodies'> }),
    });
    expect(steps).toEqual({ approve: 'completed', undoApproval: 'completed', reject: 'completed' });
  });
});

/**
 * A heavy outline (~430 KiB, 24,000 points) a deployment can store, with water to merge over: a shore
 * of 8,000 points around (0.5, 0.5) and two islands of 8,000 each, clear of the middle — as heavy as a
 * merge's time budget lets a survivor be (R12: an outline near the document limit, read and written
 * whole a dozen times, passes 400 ms on its bytes alone).
 */
function heavyShore() {
  const island = (cx: number, cy: number) => {
    const pts: number[][] = [];
    for (let i = 0; i < 8_000; i++) {
      const a = (2 * Math.PI * i) / 8_000;
      pts.push([cx + 0.02 * Math.cos(a), cy + 0.02 * Math.sin(a)]);
    }
    pts.push(pts[0] as number[]);
    return pts;
  };
  return {
    type: 'Polygon' as const,
    coordinates: [ring(8_000), island(0.3, 0.5), island(0.7, 0.5)],
  };
}

/** A small drawing in the middle of the shore, pending and filed, its candidate the lake. */
async function drawnIn(t: T, by: Id<'profiles'>, lake: Id<'waterBodies'>) {
  return t.run(async (ctx) => {
    const id = (await ctx.db.insert('waterBodies', {
      name: 'Drawn',
      searchText: 'Drawn',
      type: 'lakePond',
      source: 'user',
      dedupStatus: 'suspected_duplicate',
      duplicateCandidateIds: [lake],
      reviewStatus: 'pending',
      createdByUserId: by,
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [0.45, 0.45],
            [0.45, 0.55],
            [0.55, 0.55],
            [0.55, 0.45],
            [0.45, 0.45],
          ],
        ],
      },
      centroid: { lat: 0.5, lng: 0.5 },
      bbox: { minLat: 0.45, minLng: 0.45, maxLat: 0.55, maxLng: 0.55 },
      createdAt: NOW - 1000,
    } as never)) as Id<'waterBodies'>;
    const { bodySource } = await import('./lib/inboxItems');
    await fileMember(ctx, bodySource(id));
    return id;
  });
}

describe('heavy rows: a merge (B01-5d)', () => {
  /** Staff, a skater, and a lake whose outline is near the document limit. */
  async function heavyLake() {
    const t = harness();
    const mod = await person(t, 'mod', 'moderator');
    const skater = await person(t, 'skater');
    const lake = (await t.run((ctx) =>
      ctx.db.insert('waterBodies', {
        name: 'Heavy Lake',
        searchText: 'Heavy Lake',
        type: 'lakePond',
        source: 'osm',
        dedupStatus: 'clean',
        polygon: heavyShore(),
        centroid: { lat: 0.5, lng: 0.5 },
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        createdAt: NOW,
      } as never),
    )) as Id<'waterBodies'>;
    await markReady(t);
    return { t, mod, skater, lake };
  }

  test(
    'a heavy survivor: the merge fits and completes; mergeDrawn, measuring its overlap too, is refused',
    async () => {
      const w = await heavyLake();
      const viaMerge = await drawnIn(w.t, w.skater.id, w.lake);
      const viaInbox = await drawnIn(w.t, w.skater.id, w.lake);
      const preview = await w.mod.as.query(api.bodyConsole.mergePreview, {
        loserId: viaMerge,
        survivorId: w.lake,
      });
      expect(preview).toMatchObject({ ok: true, tooBig: false });
      const itemId = await w.t.run(async (ctx) => {
        const m = await ctx.db
          .query('inboxItemMembers')
          .withIndex('by_source', (q) =>
            q.eq('sourceTable', 'waterBodies').eq('sourceId', viaInbox),
          )
          .first();
        return m?.itemId as Id<'inboxItems'>;
      });
      const steps = await matrix({
        item: () => w.mod.as.query(api.inbox.item, { ref: `body:${viaInbox}` }),
        merge: () =>
          w.mod.as.mutation(api.waterBodies.merge, { survivorId: w.lake, loserId: viaMerge }),
        mergeDrawn: () =>
          w.mod.as.mutation(api.inboxWrites.mergeDrawn, { itemId, survivorId: w.lake }),
      });
      // The Inbox's merge measures the drawing's share of its survivor in its own transaction too:
      // ~24,000 more points of geometry, past the time budget (R12, `lib/mergeLoad`) — refused with
      // the sentence, never a merge that runs out of time.
      expect(steps).toEqual({ item: 'completed', merge: 'completed', mergeDrawn: 'refused' });
      expect((await w.t.run((ctx) => ctx.db.get(viaInbox)))?.reviewStatus).toBe('pending');
    },
    HEAVY_TIMEOUT,
  );

  test(
    'a heavy loser past one transaction: refused by the preview and the write, before any write',
    async () => {
      const w = await heavyLake();
      const loser = await drawnIn(w.t, w.skater.id, w.lake);
      // Put-ins whose names no writer caps, each near the document limit — 7 MiB that would move.
      for (let start = 0; start < 8; start += 4) {
        await w.t.run(async (ctx) => {
          for (let i = start; i < start + 4; i++) {
            await ctx.db.insert('putIns', {
              waterBodyId: loser,
              coord: { lat: 0.5, lng: 0.5 },
              source: 'osm',
              status: 'visible',
              name: `${i}${'P'.repeat(900 * 1024)}`,
              createdAt: NOW,
            });
          }
        });
      }
      const preview = await w.mod.as.query(api.bodyConsole.mergePreview, {
        loserId: loser,
        survivorId: w.lake,
      });
      expect(preview).toMatchObject({ ok: true, tooBig: true });
      if (preview.ok) expect(preview.moves.putIns.capped).toBe(true);
      const steps = await matrix({
        merge: () =>
          w.mod.as.mutation(api.waterBodies.merge, { survivorId: w.lake, loserId: loser }),
      });
      expect(steps).toEqual({ merge: 'refused' });
      const after = await w.t.run(async (ctx) => ({
        loser: await ctx.db.get(loser),
        moved: (
          await ctx.db
            .query('putIns')
            .withIndex('by_water_body', (q) => q.eq('waterBodyId', w.lake))
            .take(1)
        ).length,
      }));
      expect(after.loser?.dedupStatus).toBe('suspected_duplicate');
      expect(after.moved).toBe(0);
    },
    HEAVY_TIMEOUT,
  );
});
