/**
 * The dev inbox seed end to end in a `convex-test` world (D287): the plan filed through the real
 * public mutations — as each fake person, and as the operator — exactly as `scripts/seed-inbox`
 * drives it (`state` → file every ready step → `state` again), the lanes read through
 * `inbox.lanes`, a second run filing nothing, and the clear leaving every table as it found it.
 */

import {
  KNOW_BEFORE_YOU_GO,
  NOTIFICATION_PREF_KEYS,
  representativePoint,
  TERMS,
} from '@skating/core';
import { makeFunctionReference } from 'convex/server';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { patchBody } from '../test/bodyFixtures';
import { api, internal } from './_generated/api';
import type { Doc, Id, TableNames } from './_generated/dataModel';
import type { SeedCall, SeedState } from './inboxSeed';
import {
  INBOX_LEAVE_COST,
  loopPath,
  offset,
  PREFS_OFF,
  prefsDrifted,
  SEED_PHOTO_CAPTIONS,
  seedKey,
  seedSteps,
} from './inboxSeed';
import { mergeLoadOf, THRESHOLDS } from './lib/mergeLoad';
import { ACTION_LIFETIME_MS } from './lib/photoFiles';
import { recordFailure } from './lib/recurringWork';
import { DEV_DEPLOYMENT, SEED_CAST, SEED_DEV_ONLY } from './lib/seedPeople';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const OPERATOR = 'user_operator';

const PREFS = {
  activityDetected: false,
  bountyRequest: false,
  hazardConfirmation: false,
  bountyAnswered: false,
  reportRated: false,
  reportCommented: false,
  contentFlagResolved: false,
  favoriteReport: false,
  nearbyReportDigest: false,
  greatReportNearby: false,
  moderatorDecision: false,
  supportEmailReceived: false,
};

/** A square body of `km` a side at `(lat, lng)`, through the canonical import as dev's came. */
async function body(t: T, name: string, lat: number, lng: number, km = 2) {
  const d = km / 111;
  const polygon: Polygon = {
    type: 'Polygon',
    coordinates: [
      [
        [lng, lat],
        [lng, lat + d],
        [lng + d, lat + d],
        [lng + d, lat],
        [lng, lat],
      ],
    ],
  };
  const externalId = `way/${name.replace(/\W+/g, '')}`;
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: [
      {
        source: 'osm',
        states: ['NH'],
        externalId,
        osmId: externalId,
        name,
        type: 'lakePond',
        polygon,
        bbox: { minLat: lat, minLng: lng, maxLat: lat + d, maxLng: lng + d },
        centroid: { lat: lat + d / 2, lng: lng + d / 2 },
        surfaceAreaSqM: km * km * 1_000_000,
      },
    ],
  });
  const row = (await t.run((ctx) => ctx.db.query('waterBodies').collect())).find(
    (b) => b.externalId === externalId,
  );
  if (!row) throw new Error('seed failed');
  return row._id;
}

/** Dev, as far as the seed can tell: its five named bodies, one of each standing, a launch, staff. */
async function devWorld(t: T) {
  const operator = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: OPERATOR,
      displayName: 'Operator Person',
      username: 'operator',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1980, 0, 1),
      reputationPoints: 0,
      role: 'admin',
      status: 'active',
      createdAt: Date.now(),
    }),
  );
  const mascoma = await body(t, 'Mascoma Lake', 43.6, -72.1);
  const caspian = await body(t, 'Caspian Lake', 44.6, -72.3);
  await body(t, 'Lake Morey', 43.9, -72.15);
  await body(t, 'Tomhannock Reservoir', 42.85, -73.6);
  await body(t, 'Newfound Lake', 43.65, -71.78, 4);
  const dormant = await body(t, 'Sleepy Pond', 44.1, -72.4, 1);
  const closed = await body(t, 'Gated Pond', 44.2, -72.5, 1);
  const removed = await body(t, 'Gone Pond', 44.3, -72.6, 1);
  await t.run(async (ctx) => {
    await patchBody(ctx, dormant, {
      dormant: { since: Date.now() - 400 * 86_400_000, reason: 'inactive' },
    });
    await patchBody(ctx, closed, {
      publicAccess: {
        verdict: 'none',
        decidedAt: Date.now() - 86_400_000,
        decidedByUserId: operator,
      },
    });
    await patchBody(ctx, removed, { removedAt: Date.now() - 86_400_000, removalReason: 'junk' });
    await ctx.db.insert('putIns', {
      waterBodyId: caspian,
      coord: { lat: 44.601, lng: -72.3 },
      source: 'osm',
      status: 'visible',
      createdAt: Date.now(),
    });
  });
  // Dev's towns are loaded: one under the merge-proof pair, whose pins name it (B01-5d).
  await t.mutation(internal.adminAreas.importCanonical, {
    areas: [
      {
        externalId: 'tiger/5000912345',
        name: 'Proofton',
        level: 'town',
        state: 'VT',
        polygon: {
          type: 'Polygon',
          coordinates: [
            [
              [-72.3, 44.62],
              [-72.3, 44.75],
              [-72.12, 44.75],
              [-72.12, 44.62],
              [-72.3, 44.62],
            ],
          ],
        },
        bbox: { minLat: 44.62, minLng: -72.3, maxLat: 44.75, maxLng: -72.12 },
        centroid: { lat: 44.685, lng: -72.21 },
      },
    ],
  });
  // Dev's cards are computed: every body has its summary before the seed touches it.
  for (const b of await t.run((ctx) => ctx.db.query('waterBodies').collect())) {
    await t.mutation(internal.waterBodies.refreshOneBodySummary, {
      waterBodyId: b._id,
      now: Date.now(),
    });
  }
  // Dev's library is built: every body has its rows and counts before the seed touches it.
  for (let more = true; more; ) {
    more = (await t.mutation(internal.bodyLibrary.drainQueue, {})).more;
  }
  return { operator, mascoma };
}

/**
 * Real people beside the seed, on its own bodies: an author with a recent report on Mascoma Lake and
 * a pin on Tomhannock Reservoir, and a fan who favorited Mascoma and has an open bounty there — each
 * with every toggle on, a push token and an email.
 */
async function realLife(t: T) {
  const make = (clerkUserId: string) =>
    t.run(async (ctx) => {
      const id = await ctx.db.insert('profiles', {
        clerkUserId,
        displayName: `${clerkUserId} Person`,
        username: clerkUserId,
        driveTimePrefMinutes: 60,
        profileVisibility: 'public',
        notificationPrefs: Object.fromEntries(
          Object.keys(PREFS).map((k) => [k, true]),
        ) as typeof PREFS,
        channelPrefs: { push: true, email: true },
        email: `${clerkUserId}@example.test`,
        dateOfBirth: Date.UTC(1985, 0, 1),
        reputationPoints: 0,
        // As onboarding writes them (`consent.acceptTerms`, from `lib/profileIdentity`).
        reportCount: 0,
        commentCount: 0,
        role: 'member',
        status: 'active',
        createdAt: Date.now(),
      });
      await ctx.db.insert('pushTokens', {
        userId: id,
        token: `ExponentPushToken[${clerkUserId}]`,
        platform: 'android',
        createdAt: Date.now(),
        lastSeenAt: Date.now(),
      });
      return id;
    });
  const author = await make('user_author');
  const fan = await make('user_fan');
  const bodies = await t.run((ctx) => ctx.db.query('waterBodies').collect());
  const named = (name: string) => {
    const b = bodies.find((x) => x.name === name);
    if (!b) throw new Error(name);
    return b;
  };
  const mascoma = named('Mascoma Lake');
  const tomhannock = named('Tomhannock Reservoir');
  const as = t.withIdentity({ subject: 'user_author' });
  // The same ice as the seed's black-ice report, a few hours apart: every corroboration and
  // contradiction rule would pair them.
  await as.mutation(api.reports.create, {
    waterBodyId: mascoma._id,
    skateEndTime: Date.now() - 6 * 3_600_000,
    iceTypes: ['black_ice'],
    skateQuality: 'good',
  });
  const p = tomhannock.representativePoint ?? tomhannock.centroid;
  await as.mutation(api.hazards.create, {
    waterBodyId: tomhannock._id,
    type: 'wet_crack',
    geometryKind: 'point_radius',
    geometry: { type: 'Point', coordinates: [p.lng, p.lat + 200 / 111_320] },
    radiusMeters: 40,
  });
  await t.run(async (ctx) => {
    await ctx.db.insert('waterBodyFavorites', {
      userId: fan,
      waterBodyId: mascoma._id,
      createdAt: Date.now(),
    });
    await ctx.db.insert('bounties', {
      requesterId: fan,
      waterBodyId: mascoma._id,
      windowHours: 48,
      rewardPoints: 10,
      fulfillingReportIds: [],
      status: 'open',
      createdAt: Date.now() - 48 * 3_600_000,
      expiresAt: Date.now() + 86_400_000,
    });
  });
  await settle(t);
  return [author, fan];
}

/** Everything of a real person's the seed could have touched. */
async function realState(t: T, people: Id<'profiles'>[]) {
  const json = await t.run(async (ctx) => {
    const mine = <R extends { userId?: Id<'profiles'> }>(rows: R[]) =>
      rows.filter((r) => r.userId !== undefined && people.includes(r.userId)).length;
    return JSON.stringify({
      profiles: await Promise.all(
        people.map(async (id) => {
          const p = await ctx.db.get(id);
          return [p?.reputationPoints, p?.contradictionCount, p?.reportCount, p?.badges, p?.status];
        }),
      ),
      reports: (await ctx.db.query('reports').collect())
        .filter((r) => people.includes(r.authorId))
        .map((r) => [r.conflicting, r.contradiction, r.moderationStatus]),
      hazards: (await ctx.db.query('hazards').collect())
        .filter((h) => h.createdByUserId !== undefined && people.includes(h.createdByUserId))
        .map((h) => [h.status, h.mergedIntoHazardId, h.moderationStatus]),
      // A real person's bounties (the merge-proof pair's is a fake person's, on the seed's body).
      bounties: (await ctx.db.query('bounties').collect())
        .filter((b) => people.includes(b.requesterId))
        .map((b) => b.fulfillingReportIds),
      pointEvents: mine(await ctx.db.query('pointEvents').collect()),
      queued: mine(await ctx.db.query('notificationQueue').collect()),
      notified: mine(await ctx.db.query('notifications').collect()),
      flagsAbout: (await ctx.db.query('contentFlags').collect()).filter(
        (f) => f.subjectUserId != null && people.includes(f.subjectUserId),
      ).length,
    });
  });
  return JSON.parse(json) as unknown;
}

/**
 * What a ready step acts on, as `[table, id]` — every id a step's arguments name. The plan's own
 * rule: a seed step acts on what the fake people wrote, on a fake person, or on a body (no one's).
 */
function targetsOf(call: SeedCall): [string, string][] {
  const a = call.args as Record<string, unknown>;
  const out: [string, string][] = [];
  const add = (table: string, key: string) => {
    if (typeof a[key] === 'string') out.push([table, a[key] as string]);
  };
  if (
    call.fn === 'contentFlags:flag' ||
    call.fn === 'moderation:setModerationStatus' ||
    call.fn === 'moderation:keepOnRecord'
  ) {
    const table = {
      report: 'reports',
      comment: 'comments',
      accessAlert: 'accessAlerts',
      hazard: 'hazards',
      user: 'profiles',
      waterbody: 'waterBodies',
      post: 'posts',
    }[a.targetType as string];
    if (table) add(table, 'targetId');
  }
  if (call.fn === 'ratings:rate') add('reports', 'targetId');
  add('reports', 'reportId');
  add('hazards', 'hazardId');
  add('accessAlerts', 'accessAlertId');
  add('profiles', 'userId');
  add('waterBodyRequests', 'requestId');
  add('contentFlags', 'flagId');
  add('gpsActivities', 'activityId');
  add('inboxItems', 'itemId');
  if (call.fn === 'waterBodies:approve' || call.fn === 'waterBodies:reject') {
    add('drawnBodies', 'waterBodyId');
  }
  return out;
}

/** The paths at which two JSON values differ, so a failure says where (`bodies.Lake Morey.publicAccess`). */
function diffPaths(a: unknown, b: unknown, at = ''): string[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (
    a &&
    b &&
    typeof a === 'object' &&
    typeof b === 'object' &&
    !Array.isArray(a) &&
    !Array.isArray(b)
  ) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].flatMap((k) =>
      diffPaths(
        (a as Record<string, unknown>)[k],
        (b as Record<string, unknown>)[k],
        at ? `${at}.${k}` : k,
      ),
    );
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    return a.flatMap((x, i) => diffPaths(x, b[i], `${at}[${i}]`));
  }
  return [`${at}: ${JSON.stringify(a)?.slice(0, 160)} → ${JSON.stringify(b)?.slice(0, 160)}`];
}

/** Dev's crons, as they'd have run within the minute: geometry facts, the library, the cards. */
async function crons(t: T) {
  await settle(t);
  for (let i = 0; i < 20; i++) {
    const r = await t.action(internal.bodyGeo.computeDue, {});
    if (r.computed + r.failed === 0) break;
  }
  await drainLibrary(t);
  // The cards' due sweep (the cron's batch), to the end of what is due now.
  for (let more = true; more; ) {
    more = (await t.mutation(internal.waterBodies.refreshDueBodySummaries, {})).more;
  }
  await settle(t);
  await drainLibrary(t);
}

/**
 * Real people around everything the seed touches, before it runs: a real access report on Lake
 * Morey (the body the old plan ruled accessible when no body was), and `realLife`'s author, pin,
 * fan, favorite and bounty.
 */
async function realAround(t: T) {
  const [author, fan] = await realLife(t);
  const bodies = await t.run((ctx) => ctx.db.query('waterBodies').collect());
  const id = (name: string) => bodies.find((b) => b.name === name)?._id as Id<'waterBodies'>;
  const reporter = t.withIdentity({ subject: 'user_fan' });
  const accessFlag = await reporter.mutation(api.contentFlags.flag, {
    targetType: 'waterbody',
    targetId: id('Lake Morey'),
    reason: 'no_public_access',
    note: 'The town lot has a no-trespassing sign.',
  });
  // And a real comment on the real report, which nothing of the seed's may touch.
  const realReport = await t.run(
    async (ctx) =>
      (await ctx.db.query('reports').collect()).find((r) => r.authorId === author)
        ?._id as Id<'reports'>,
  );
  await reporter.mutation(api.comments.create, {
    reportId: realReport,
    body: 'Thanks — heading there Saturday.',
  });
  return { people: [author as Id<'profiles'>, fan as Id<'profiles'>], accessFlag };
}

/**
 * Every real row the seed could have written to, as JSON: each real body's stored document (its
 * card's `updatedAt` aside — a recompute stamps it even when nothing changed), its geometry facts,
 * links to bodies that no longer exist, and the real people's profiles, flags and their Inbox
 * members, reports, pins, bounties, notifications and points.
 */
async function realRows(t: T, people: Id<'profiles'>[]) {
  const json = await t.run(async (ctx) => {
    const bodies = (await ctx.db.query('waterBodies').collect()).filter((b) => b.source !== 'user');
    const live = new Set((await ctx.db.query('waterBodies').collect()).map((b) => b._id as string));
    const facts = await ctx.db.query('bodyGeoFacts').collect();
    const links = await ctx.db.query('bodyGeoLinks').collect();
    const mine = (id: string | undefined) =>
      id !== undefined && people.includes(id as Id<'profiles'>);
    const real = (id: string) => bodies.some((b) => b._id === id);
    const flags = (await ctx.db.query('contentFlags').collect()).filter((f) => mine(f.flaggerId));
    const members = await ctx.db.query('inboxItemMembers').collect();
    const items = await ctx.db.query('inboxItems').collect();
    return JSON.stringify({
      bodies: Object.fromEntries(
        bodies.map((b) => {
          const { summary, ...rest } = b;
          const { updatedAt: _u, ...card } = summary ?? ({} as Record<string, unknown>);
          return [b.name, { ...rest, summary: card }];
        }),
      ),
      facts: Object.fromEntries(
        facts
          .filter((f) => bodies.some((b) => b._id === f.waterBodyId))
          .map((f) => [f.waterBodyId, (f.neighbors ?? []).map((n) => n.waterBodyId).sort()]),
      ),
      orphanLinks: links.filter((l) => !live.has(l.waterBodyId) || !live.has(l.neighborId)).length,
      profiles: await Promise.all(people.map((id) => ctx.db.get(id))),
      flags: flags.map((f) => {
        const m = members.find((x) => x.sourceId === f._id);
        const item = items.find((i) => i._id === m?.itemId);
        return [f.status, f.resolvedAt ?? null, m?.status ?? null, item?.status ?? null];
      }),
      reports: (await ctx.db.query('reports').collect()).filter((r) => mine(r.authorId)),
      comments: (await ctx.db.query('comments').collect()).filter((c) => mine(c.authorId)),
      hazards: (await ctx.db.query('hazards').collect()).filter((h) => mine(h.createdByUserId)),
      // Those on real bodies: the merge-proof pair's launch and bounty sit on the seed's own (B01-5d).
      bounties: (await ctx.db.query('bounties').collect()).filter((x) => real(x.waterBodyId)),
      putIns: (await ctx.db.query('putIns').collect()).filter((x) => real(x.waterBodyId)),
      queued: (await ctx.db.query('notificationQueue').collect()).filter((q) => mine(q.userId)),
      notified: (await ctx.db.query('notifications').collect()).filter((q) => mine(q.userId)),
      points: (await ctx.db.query('pointEvents').collect()).filter((e) => mine(e.userId)),
    });
  });
  return JSON.parse(json) as Record<string, unknown>;
}

/** Every table's row count — what the clear must put back. */
async function counts(t: T) {
  const tables = Object.keys(schema.tables) as TableNames[];
  return t.run(async (ctx) => {
    const out: Record<string, number> = {};
    for (const table of tables) out[table] = (await ctx.db.query(table).collect()).length;
    return out;
  });
}

/** The script's loop, against the world: `state`, file every ready step as its actor, again. */
async function runSeed(t: T) {
  await t.mutation(internal.inboxSeed.ensurePeople, { apply: true });
  const filed: string[] = [];
  const calls: SeedCall[] = [];
  const failed: { key: string; error: string }[] = [];
  for (let wave = 0; wave < 20; wave++) {
    const s = (await t.query(internal.inboxSeed.state, {})) as SeedState;
    const ready = s.ready.filter((c) => !failed.some((f) => f.key === c.key));
    if (ready.length === 0) return { filed, failed, calls, last: s };
    for (const call of ready) {
      try {
        await fileStep(t, call);
        filed.push(call.key);
        calls.push(call);
      } catch (err) {
        failed.push({ key: call.key, error: err instanceof Error ? err.message : String(err) });
      }
    }
    await settle(t);
  }
  throw new Error('the seed did not settle in 20 waves');
}

/** A registered Convex function as its module exports it: its kind and visibility. */
type Registered = {
  isQuery?: boolean;
  isMutation?: boolean;
  isAction?: boolean;
  isPublic?: boolean;
  isInternal?: boolean;
};

/** The function a step names (`module:export`), from the deployment's own modules. */
async function registered(fn: string): Promise<Registered | undefined> {
  const [path, name] = fn.split(':') as [string, string];
  const load = modules[`./${path}.ts`];
  if (!load) return undefined;
  const mod = (await load()) as Record<string, unknown>;
  return mod[name] as Registered | undefined;
}

/**
 * Why a step can't be made the way the script makes it, or `null`: a step made as a person goes out
 * through `convex run --identity`, which reaches **public** functions only — an internal one is "Could
 * not find function" on the deployment, though it resolves in-process (the `mp-bounty` step on #173).
 */
function unreachable(as: SeedCall['as'], fn: string, f: Registered | undefined) {
  if (f === undefined) return `${fn} is not a function the deployment has`;
  if (!(f.isQuery || f.isMutation || f.isAction)) return `${fn} is not a query, mutation or action`;
  if (as !== 'bare' && (f.isInternal === true || f.isPublic !== true)) {
    return `${fn} is internal, so a call as a person can't reach it`;
  }
  return null;
}

/**
 * File one step as the script does: as its person (or bare), through the function's own kind — and
 * only if the script could reach it, so a step the deployment would refuse fails here too. Its args
 * meet the function's validator: convex-test checks them, as the deployment does.
 */
/**
 * Run what is scheduled to its end — each function in flight finished with the clock **frozen**, then
 * the clock moved to the next timer, one at a time — so a photo's rotation action finishes before its
 * watch's clock passes the action's lifetime, as on a real backend. (`finishAllScheduledFunctions`
 * moves the fake clock on every tick while a function runs, so the watch would find every attempt
 * "dead" mid-flight and the rotation would never land.)
 */
async function settle(t: T) {
  for (let i = 0; i < 5_000; i++) {
    await t.finishInProgressScheduledFunctions();
    if (vi.getTimerCount() === 0) return;
    vi.advanceTimersToNextTimer();
  }
  throw new Error('the scheduled work did not settle');
}

async function fileStep(t: T, call: SeedCall) {
  const f = await registered(call.fn);
  const why = unreachable(call.as, call.fn, f);
  if (why !== null) throw new Error(why);
  const subject = call.as === 'bare' ? null : call.as === 'operator' ? OPERATOR : call.clerkUserId;
  if (subject === undefined) throw new Error(`no subject for ${call.key}`);
  const as = subject === null ? t : t.withIdentity({ subject, via: 'seed-inbox' });
  let args = call.args;
  if (call.upload) {
    // As the script does it: an upload URL as the person (the public path, refused to a minor),
    // then the two files' bytes stored — here straight into storage, standing in for the POST.
    const why2 = unreachable(
      call.as,
      'photos:generateUploadUrl',
      await registered('photos:generateUploadUrl'),
    );
    if (why2 !== null) throw new Error(why2);
    // One address per file, as the script mints them (an ordinary photo spends both, B07-2).
    for (const _slot of ['full', 'thumb']) {
      await as.mutation(makeFunctionReference<'mutation'>('photos:generateUploadUrl'), {});
    }
    const [storageId, thumbStorageId] = await t.run(async (ctx) => [
      await ctx.storage.store(new Blob([seedPng(call.key, 'full')], { type: 'image/png' })),
      await ctx.storage.store(new Blob([seedPng(call.key, 'thumb')], { type: 'image/png' })),
    ]);
    args = { ...args, storageId, thumbStorageId };
  }
  if (f?.isAction) return as.action(makeFunctionReference<'action'>(call.fn), args);
  if (f?.isQuery) return as.query(makeFunctionReference<'query'>(call.fn), args);
  return as.mutation(makeFunctionReference<'mutation'>(call.fn), args);
}

/** Bytes standing in for a seed photo's file: distinct per step and slot (the script's are real PNGs). */
function seedPng(key: string, slot: 'full' | 'thumb'): string {
  return `\x89PNG seed ${key} ${slot}`;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('CONVEX_CLOUD_URL', `https://${DEV_DEPLOYMENT}.convex.cloud`);
  vi.stubEnv('DEPLOYMENT_TIER', 'dev');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Run `clear` to done, as the script does; how many calls it took and what it removed. */
async function runClear(t: T, budgetBytes?: number) {
  const removed: Record<string, number> = {};
  for (let calls = 1; calls <= 2_000; calls++) {
    const out = await t.mutation(
      internal.inboxSeed.clear,
      budgetBytes !== undefined ? { budgetBytes } : {},
    );
    const moved = Object.values(out.removed).reduce((a, b) => a + b, 0);
    // Every call removes something or finishes — never wedges.
    if (!out.done && moved === 0) throw new Error(`clear made no progress on call ${calls}`);
    for (const [k, n] of Object.entries(out.removed)) removed[k] = (removed[k] ?? 0) + n;
    if (out.done) return { calls, removed };
  }
  throw new Error('the clear did not finish');
}

/** What a stored-count table says, without its zero rows (a count that went 1 → 0 keeps its row). */
async function tallies(t: T) {
  return t.run(async (ctx) => {
    const read = async (table: 'inboxCounts' | 'peopleCounts' | 'bodyLibraryCounts') =>
      Object.fromEntries(
        (await ctx.db.query(table).collect())
          .filter((r) => r.count !== 0)
          .map((r) => [`${'lane' in r ? `${r.lane}:${r.scope}:` : ''}${r.key}`, r.count]),
      );
    return {
      inboxCounts: await read('inboxCounts'),
      peopleCounts: await read('peopleCounts'),
      bodyLibraryCounts: await read('bodyLibraryCounts'),
    };
  });
}

/** The tables the clear leaves by design: anonymous counters no row of which names a person. */
const UNATTRIBUTED = new Set(['textLengthEvents', 'externalApiCalls', 'metricSnapshots']);
/** The stored counts: compared by what they count, above. */
// `corpusTaskCounts` since B01-7c: the seed's place name moves `open:placeNames`, and its clear moves it
// back to zero — the row stays, as every count row does.
const COUNTS = new Set(['inboxCounts', 'peopleCounts', 'bodyLibraryCounts', 'corpusTaskCounts']);

async function drainLibrary(t: T) {
  for (let more = true; more; ) more = (await t.mutation(internal.bodyLibrary.drainQueue, {})).more;
}

const lanesOf = async (t: T) => {
  const view = await t
    .withIdentity({ subject: OPERATOR })
    .query(api.inbox.lanes, { now: Date.now(), dayStart: Date.now() - 3_600_000 });
  return {
    allOpen: view.allOpen,
    decided: view.decided,
    lanes: Object.fromEntries(view.lanes.map((l) => [l.lane, { open: l.open, ...l.facets }])),
  };
};

describe('every step of the plan, as the script makes it', () => {
  test('a step made as a person names a public function — never an internal one', async () => {
    // Statically, over the whole plan — not only the steps a run here reaches: the script makes a
    // person's step through `convex run --identity`, which finds public functions only.
    const steps = seedSteps();
    // 121 at B01-5d, B01-5f's note and reply on t-bug (`support:addNote`, `support:reply`), and
    // B06's Feedback ticket.
    expect(steps).toHaveLength(134);
    const refused: string[] = [];
    for (const step of steps) {
      const why = unreachable(step.as, step.fn, await registered(step.fn));
      if (why !== null) refused.push(`${step.key}: ${why}`);
    }
    expect(refused).toEqual([]);
    expect(steps.filter((s) => s.as !== 'bare').length).toBeGreaterThan(100);
  });

  test('the check refuses an internal function as a person, and a name the deployment lacks', async () => {
    expect(
      unreachable('elin', 'bounties:createChecked', await registered('bounties:createChecked')),
    ).toBe("bounties:createChecked is internal, so a call as a person can't reach it");
    expect(
      unreachable('bare', 'bounties:createChecked', await registered('bounties:createChecked')),
    ).toBeNull();
    expect(unreachable('operator', 'bounties:nope', await registered('bounties:nope'))).toBe(
      'bounties:nope is not a function the deployment has',
    );
    expect(unreachable('operator', 'nowhere:x', await registered('nowhere:x'))).toBe(
      'nowhere:x is not a function the deployment has',
    );
    expect(
      unreachable('operator', 'inboxSeed:seedKey', await registered('inboxSeed:seedKey')),
    ).toBe('inboxSeed:seedKey is not a query, mutation or action');
  });
});

describe('the seed, end to end', () => {
  test('files every step through the real mutations; the lanes hold the plan; a second run files nothing; the clear puts every table back', async () => {
    const t = harness();
    const urls: string[] = [];
    vi.stubEnv('CLERK_SECRET_KEY', 'sk_test');
    // Mail configured (placeholders only), so a seed path that reached the sender would show up as a
    // Resend call below (B01-5f: the seed must be incapable of sending mail).
    vi.stubEnv('RESEND_API_KEY', 're_test_placeholder');
    vi.stubEnv('SUPPORT_FROM_EMAIL', 'Gli Support <support@example.test>');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        urls.push(String(input instanceof Request ? input.url : input));
        return new Response(JSON.stringify({ hourly: { time: [] } }), { status: 200 });
      }),
    );
    await devWorld(t);
    const real = await realLife(t);
    await crons(t);
    const realBefore = await realState(t, real);
    const before = await counts(t);
    const beforeTallies = await tallies(t);

    const beforeApply = urls.length;
    const run = await runSeed(t);
    const byHost = (list: string[]) =>
      list.reduce<Record<string, number>>((acc, u) => {
        const host = new URL(u).hostname;
        acc[host] = (acc[host] ?? 0) + 1;
        return acc;
      }, {});
    // A full apply's external calls: the three admit asks' catalog lookups (USGS 3DHP), and no
    // weather (every seeded report carries its own conditions, so none schedules the auto-fill).
    expect(byHost(urls.slice(beforeApply))).toEqual({ 'hydro.nationalmap.gov': 3 });
    // The seed touched nothing of a real person's — not a point, a tally, a report, a pin, a bounty
    // or a notification — though their report, pin, favorite and bounty sit on its bodies.
    expect(await realState(t, real)).toEqual(realBefore);
    // And by the plan's own rule: every step acts on what the fake people wrote, on one of them, or
    // on a body.
    const seedIds = await t.run(async (ctx) => {
      const fake = new Set(
        (await ctx.db.query('profiles').collect())
          .filter((p) => p.clerkUserId.startsWith('seed_inbox_'))
          .map((p) => p._id as string),
      );
      const owned = new Set<string>(fake);
      const add = (id: string, owner: string | undefined) => {
        if (owner !== undefined && fake.has(owner)) owned.add(id);
      };
      for (const r of await ctx.db.query('reports').collect()) add(r._id, r.authorId);
      for (const r of await ctx.db.query('comments').collect()) add(r._id, r.authorId);
      for (const r of await ctx.db.query('hazards').collect()) add(r._id, r.createdByUserId);
      for (const r of await ctx.db.query('accessAlerts').collect()) add(r._id, r.createdByUserId);
      for (const r of await ctx.db.query('waterBodyRequests').collect()) add(r._id, r.requesterId);
      for (const r of await ctx.db.query('contentFlags').collect()) add(r._id, r.flaggerId);
      for (const r of await ctx.db.query('gpsActivities').collect()) add(r._id, r.userId);
      for (const b of await ctx.db.query('waterBodies').collect()) add(b._id, b.createdByUserId);
      // An Inbox item is the fake people's when every member was filed by one of them.
      const members = await ctx.db.query('inboxItemMembers').collect();
      for (const item of await ctx.db.query('inboxItems').collect()) {
        const of = members.filter((m) => m.itemId === item._id);
        if (
          of.length > 0 &&
          of.every((m) => m.filedByUserId !== undefined && fake.has(m.filedByUserId))
        ) {
          owned.add(item._id);
        }
      }
      return [...owned];
    });
    const seedOwned = new Set(seedIds);
    for (const call of run.calls) {
      for (const [table, id] of targetsOf(call)) {
        if (table === 'waterBodies') continue;
        expect([call.key, table, seedOwned.has(id)]).toEqual([call.key, table, true]);
      }
    }
    // Dev's library cron builds the drawn bodies' rows, as it would within the minute.
    await drainLibrary(t);
    expect(run.failed).toEqual([]);
    expect(run.last.waiting).toEqual([]);
    expect(run.last.unavailable).toEqual([]);
    expect(run.last.ready).toEqual([]);
    expect(run.last.done).toHaveLength(seedSteps().length);

    // The merge-proof pair (B01-5d) adds four open items — its drawing, an access report on each of
    // its two sides, its bay ask — and its two seed lakes' approvals to the decided.
    expect(await lanesOf(t)).toEqual({
      allOpen: 30,
      decided: 15,
      lanes: {
        safety: { open: 2, all: 2, reports: 1, hazards: 1, people: 0 },
        accessReports: { open: 4, all: 4, disputes: 1, new: 3 },
        requests: {
          open: 6,
          all: 6,
          activate: 1,
          admit: 2,
          restore: 1,
          contest_access: 1,
          takedown: 1,
          suggest_camera: 0,
        },
        placesAsked: { open: 4, all: 4, bays: 2, landmarks: 2 },
        drawnBodies: { open: 2, all: 2, overlap: 2, newWater: 0 },
        contentFlags: { open: 7, all: 7, reports: 2, comments: 1, alerts: 1, photos: 2, people: 1 },
        support: { open: 5, all: 5, account: 1, bug: 1, safety: 1, feedback: 1, other: 1 },
      },
    });
    // The merge-proof pair (B01-5d), as the proof finds it: the drawing over two of the seed's own
    // lakes, and a preview of every row a merge would move, none of it on a real body (D287).
    const pair = await t.run(async (ctx) => {
      const bodies = await ctx.db.query('waterBodies').collect();
      const named = (name: string) => bodies.find((b) => b.name === name);
      return {
        cove: named('Merge Proof Cove'),
        pond: named('Merge Proof Pond')?._id,
        west: named('Merge Proof Pond West')?._id,
        morey: named('Morey East Bay')?.duplicateCandidateIds,
      };
    });
    expect(pair.cove?.reviewStatus).toBe('pending');
    // Both the bounty and the report it waits on are filed (dev's first run carried neither), and
    // the report sits in the cove's bay, joined to it.
    expect(run.calls.map((c) => c.key)).toEqual(expect.arrayContaining(['mp-bounty', 'mp-report']));
    const proofRows = await t.run(async (ctx) => {
      const cove = pair.cove?._id as Id<'waterBodies'>;
      const report = await ctx.db
        .query('reports')
        .withIndex('by_water_body_skate_end_time', (q) => q.eq('waterBodyId', cove))
        .unique();
      const bounty = await ctx.db
        .query('bounties')
        .withIndex('by_water_body_status', (q) => q.eq('waterBodyId', cove))
        .unique();
      const joins = report
        ? await ctx.db
            .query('reportSubAreas')
            .withIndex('by_report', (q) => q.eq('reportId', report._id))
            .collect()
        : [];
      const bays = await Promise.all(joins.map((j) => ctx.db.get(j.subAreaId)));
      return { report: report !== null, bounty: bounty !== null, bays: bays.map((b) => b?.name) };
    });
    expect(proofRows).toEqual({ report: true, bounty: true, bays: ['Proof Inlet'] });
    expect([...(pair.cove?.duplicateCandidateIds ?? [])].sort()).toEqual(
      [pair.pond, pair.west].sort(),
    );
    const survivorId = pair.cove?.duplicateCandidateIds?.[0] as Id<'waterBodies'>;
    const operatorAs = t.withIdentity({ subject: OPERATOR });
    const preview = await operatorAs.query(api.bodyConsole.mergePreview, {
      loserId: pair.cove?._id as Id<'waterBodies'>,
      survivorId,
    });
    if (!preview.ok) throw new Error(preview.refusal);
    expect(Object.fromEntries(Object.entries(preview.moves).map(([k, c]) => [k, c.count]))).toEqual(
      {
        reports: 1,
        hazards: 1,
        lakeCams: 0,
        bounties: 1,
        bodyFeatures: 0,
        putIns: 1,
        favorites: 1, // the drawing only; the other person's is dropped as a twin
        requests: 1,
        placeNames: 1,
        flags: 1, // the second report stays: its reporter already reported the survivor
        subAreas: 2,
        landmarks: 1,
        gpsActivities: 1,
      },
    );
    expect(preview).toMatchObject({
      favoritesDeduped: { count: 1, capped: false },
      baysClashing: { names: ['Proof Bay'], capped: false },
      lists: { pins: 1, aliases: 2, links: 2 },
      tooBig: false,
    });
    // The census reads the same state the same way twice.
    const census = { ids: [pair.cove?._id as Id<'waterBodies'>, survivorId] };
    const first = await t.query(internal.waterBodies.mergeProofCensus, census);
    expect(await t.query(internal.waterBodies.mergeProofCensus, census)).toBe(first);
    expect(first).toContain('Proof Inlet');

    // The Decided lane holds every decision word, each made by the operator on what a fake person
    // filed (D289), every one through the Inbox's writes or the ask's and drawing's own mutations.
    const decided = await t.run(async (ctx) => {
      const operator = (await ctx.db.query('profiles').collect()).find(
        (p) => p.clerkUserId === OPERATOR,
      );
      const items = (await ctx.db.query('inboxItems').collect()).filter(
        (i) => i.status === 'decided',
      );
      return {
        words: items.map((i) => `${i.lane}:${i.decision}`).sort(),
        byOperator: items.every((i) => i.decidedByUserId === operator?._id),
        withAction: items.every((i) => i.decisionActionId !== undefined),
      };
    });
    expect(decided).toEqual({
      words: [
        'contentFlags:dismissed',
        'contentFlags:hidden',
        'contentFlags:hidden',
        'contentFlags:removed',
        'contentFlags:restored',
        'contentFlags:unpinned',
        'drawnBodies:approved',
        'drawnBodies:approved',
        'drawnBodies:approved',
        'drawnBodies:approved',
        'drawnBodies:approved',
        'drawnBodies:approved',
        'drawnBodies:rejected',
        'requests:approved',
        'requests:declined',
      ],
      byOperator: true,
      withAction: true,
    });

    const world = await t.run(async (ctx) => {
      const items = await ctx.db.query('inboxItems').collect();
      const flags = await ctx.db.query('contentFlags').collect();
      const people = (await ctx.db.query('profiles').collect()).filter((p) =>
        p.clerkUserId.startsWith('seed_inbox_'),
      );
      return {
        members: Object.fromEntries(
          items
            .filter((i) => i.status === 'open')
            .map((i) => [
              `${i.lane}:${i.facet}:${i.key.split(':')[0]}:${i.waterBodyId ?? i.subjectUserId ?? ''}`,
              i.memberCount,
            ]),
        ),
        maxMembers: Math.max(...items.map((i) => i.memberCount)),
        safetyReport: items.find((i) => i.lane === 'safety' && i.facet === 'reports')?.memberCount,
        accessNew: items.find((i) => i.lane === 'accessReports' && i.facet === 'new')?.memberCount,
        disputes: items.find((i) => i.lane === 'accessReports' && i.facet === 'disputes')
          ?.memberCount,
        bay: items.find((i) => i.lane === 'placesAsked' && i.facet === 'bays')?.memberCount,
        landmarks: items
          .filter((i) => i.lane === 'placesAsked' && i.facet === 'landmarks')
          .map((i) => i.memberCount)
          .sort(),
        activate: items.find((i) => i.lane === 'requests' && i.facet === 'activate')?.memberCount,
        auto: flags.filter((f) => f.origin === 'auto').map((f) => [f.reason, f.occurrences]),
        reasons: [...new Set(flags.map((f) => f.reason))].sort(),
        // Named as every living profile is (D476): the two parts, and the two joined.
        named: people.every(
          (p) =>
            p.familyName?.startsWith('Test-') === true &&
            p.displayName === `${p.givenName} ${p.familyName}`,
        ),
        statuses: Object.fromEntries(
          people.map((p) => [
            p.displayName.split(' ')[0],
            [p.status, p.suspendedUntil !== undefined, p.canPostComments ?? true],
          ]),
        ),
        notified: (await ctx.db.query('notifications').collect()).filter((n) =>
          people.some((p) => p._id === n.userId),
        ).length,
        queued: (await ctx.db.query('notificationQueue').collect()).filter((n) =>
          people.some((p) => p._id === n.userId),
        ).length,
        alerts: (await ctx.db.system.query('_scheduled_functions').collect()).filter((j) =>
          j.name.startsWith('operatorAlerts:'),
        ).length,
      };
    });
    expect(world).toMatchObject({
      safetyReport: 3, // three people flag one report: one item
      accessNew: 3,
      disputes: 2,
      bay: 3,
      landmarks: [1, 2], // one place two people named, and a lookalike by name elsewhere
      activate: 2, // siblings
      named: true,
      reasons: [
        'auto_low_quality',
        'harassment',
        'inappropriate',
        'no_public_access',
        'other',
        'spam',
        'unsafe_false_report',
      ],
      statuses: {
        Ada: ['active', false, true],
        Ben: ['banned', false, true],
        Cleo: ['active', false, false],
        Dev: ['active', false, true], // suspended, then lifted
        Elin: ['active', false, true],
        Finn: ['suspended', true, true],
        Gus: ['active', false, true],
        Hana: ['active', false, true],
      },
      notified: 0,
      queued: 0,
      alerts: 0, // no operator was paged by anything a fake person did
    });
    expect(world.auto).toEqual(
      expect.arrayContaining([
        ['auto_low_quality', 3], // five thumbs down, counted from the third
        ['unsafe_false_report', 1], // the hazard nobody else found
      ]),
    );
    expect(urls.filter((u) => u.includes('clerk.com'))).toEqual([]);
    // Support's thread on the bug ticket (B01-5f): the note, and the reply stored failed (seed) with
    // no send scheduled — and driven through the send anyway, still no mail and no address lookup.
    const thread = await t.run(async (ctx) => {
      const ada = (await ctx.db.query('profiles').collect()).find((p) =>
        p.displayName.startsWith('Ada'),
      );
      const ticket = (await ctx.db.query('supportTickets').collect()).find(
        (tk) => tk.userId === ada?._id && tk.category === 'bug',
      );
      return (await ctx.db.query('supportMessages').collect()).filter(
        (m) => m.ticketId === ticket?._id,
      );
    });
    expect(thread.map((m) => [m.kind, m.status ?? null, m.failedWhy ?? null])).toEqual([
      ['note', null, null],
      ['reply', 'failed', 'seed'],
    ]);
    const sends = await t.run(async (ctx) =>
      (await ctx.db.system.query('_scheduled_functions').collect()).filter((j) =>
        /^support(\.js)?:sendReply$/.test(j.name),
      ),
    );
    expect(sends).toEqual([]);
    const reply = thread[1] as Doc<'supportMessages'>;
    const beforeSend = urls.length;
    await t.action(internal.support.sendReply, { messageId: reply._id });
    await t.run((ctx) => ctx.db.patch(reply._id, { status: 'settling', failedWhy: undefined }));
    await t.action(internal.support.sendReply, { messageId: reply._id });
    expect(urls.slice(beforeSend)).toEqual([]);
    expect((await t.run((ctx) => ctx.db.get(reply._id)))?.failedWhy).toBe('seed');

    // A second run files nothing new: every step's seed key finds its row.
    const beforeAgain = urls.length;
    const again = await runSeed(t);
    // A second apply, and the plan read, cost no external call.
    expect(urls.slice(beforeAgain)).toEqual([]);
    expect(again.filed).toEqual([]);
    expect(again.last.done).toHaveLength(run.filed.length);

    // The dry run of the clear says what it would remove, and removes nothing.
    const plan = await t.query(internal.inboxSeed.clearPlan, {});
    // The merge-proof pair adds its report and its three tracks (B01-5d); the photo report its four.
    expect(plan).toMatchObject({
      profiles: 8,
      reports: 11,
      photos: 4,
      supportTickets: 5,
      gpsActivities: 9,
    });

    const beforeClear = urls.length;
    const cleared = await runClear(t);
    const clearCalls = urls.slice(beforeClear);
    expect(clearCalls).toEqual([]);
    expect(cleared.removed.profiles).toBe(8);
    await settle(t);
    // Before any cron runs, the drawn bodies' library rows are already gone with them.
    expect((await counts(t)).bodyLibraryRows).toBe(before.bodyLibraryRows);
    // Then dev's crons re-derive what the removed rows counted on (the cards, the library, the
    // geometry facts), and every table the clear owns is back.
    await crons(t);
    const end = await counts(t);
    const left = Object.fromEntries(
      Object.entries(end)
        .filter(([k, n]) => n !== before[k] && !UNATTRIBUTED.has(k) && !COUNTS.has(k))
        .map(([k, n]) => [k, n - (before[k] ?? 0)]),
    );
    expect(left).toEqual({});
    expect(await tallies(t)).toEqual(beforeTallies);
    expect(await lanesOf(t)).toMatchObject({ allOpen: 0, decided: 0 });

    // Nothing of the merge-proof pair survives the clear.
    expect(
      await t.run(async (ctx) => ({
        bodies: (await ctx.db.query('waterBodies').collect()).filter((b) =>
          b.name.startsWith('Merge Proof'),
        ).length,
        bays: (await ctx.db.query('waterBodySubAreas').collect()).length,
        landmarks: (await ctx.db.query('bodyLandmarks').collect()).filter((l) =>
          l.name.startsWith('Proof'),
        ).length,
        placeNames: (await ctx.db.query('corpusPlaceNames').collect()).length,
        favorites: (await ctx.db.query('waterBodyFavorites').collect()).filter(
          (f) => String(f.waterBodyId) === String(pair.cove?._id),
        ).length,
      })),
    ).toEqual({ bodies: 0, bays: 0, landmarks: 0, placeNames: 0, favorites: 0 });

    // A second clear has nothing to do.
    const twice = await runClear(t);
    expect(twice.removed).toEqual({});
  });

  test('the clear walks on a small budget, a row at a time, to the same end', async () => {
    const t = harness();
    await devWorld(t);
    await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: 'user_real',
        displayName: 'Real Person',
        username: 'real_person',
        driveTimePrefMinutes: 60,
        profileVisibility: 'public',
        notificationPrefs: PREFS,
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role: 'member',
        status: 'active',
        createdAt: Date.now(),
      }),
    );
    await crons(t);
    const before = await counts(t);
    await runSeed(t);
    await drainLibrary(t);
    // What a real person writes about the fake people goes with them: a flag on a fake person's
    // report, a comment under it, a flag on a fake person.
    const real = t.withIdentity({ subject: 'user_real' });
    const blackIce = await t.run(
      async (ctx) =>
        (
          await ctx.db
            .query('reports')
            .withIndex('by_idempotency_key', (q) =>
              q.eq('idempotencyKey', 'seed-inbox:r-black-ice'),
            )
            .first()
        )?._id,
    );
    const hana = await t.run(
      async (ctx) =>
        (
          await ctx.db
            .query('profiles')
            .withIndex('by_clerk_user_id', (q) => q.eq('clerkUserId', 'seed_inbox_8'))
            .first()
        )?._id,
    );
    if (!blackIce || !hana) throw new Error('seed failed');
    await real.mutation(api.contentFlags.flag, {
      targetType: 'report',
      targetId: blackIce,
      reason: 'spam',
    });
    await real.mutation(api.comments.create, {
      reportId: blackIce,
      body: 'Where exactly were the holes?',
    });
    await real.mutation(api.contentFlags.flag, {
      targetType: 'user',
      targetId: hana,
      reason: 'other',
    });
    // One Inbox exit and a little more: about a row a call.
    const small = await runClear(t, INBOX_LEAVE_COST + 2 * 1024 * 1024);
    await crons(t);
    const full = small.calls;
    expect(full).toBeGreaterThan(40);
    await settle(t);
    const end = await counts(t);
    // The real person's flag and comment counted against their own limits (B07-2): those two rows
    // are theirs, not the seed's, and stay.
    expect(end.personLimits).toBe((before.personLimits ?? 0) + 2);
    for (const [table, n] of Object.entries(end)) {
      if (UNATTRIBUTED.has(table) || COUNTS.has(table) || table === 'bodyLibraryQueue') continue;
      if (table === 'personLimits') continue;
      expect([table, n]).toEqual([table, before[table]]);
    }
  });
});

describe('real people and real bodies, left exactly as they were found', () => {
  test('a full apply writes nothing of theirs; the clear puts back what their own acts on seeded content moved', async () => {
    const t = harness();
    await devWorld(t);
    const { people, accessFlag } = await realAround(t);
    await crons(t);
    const before = await realRows(t, people);

    const run = await runSeed(t);
    expect(run.failed).toEqual([]);
    await crons(t);
    // After the apply: nothing of a real person's, and no real body's stored state, has moved —
    // the cards of the bodies the seed reported on aside, which the clear re-derives.
    const applied = await realRows(t, people);
    const cardless = (rows: Record<string, unknown>) => ({
      ...rows,
      bodies: Object.fromEntries(
        Object.entries(rows.bodies as Record<string, Record<string, unknown>>).map(([k, b]) => [
          k,
          { ...b, summary: null },
        ]),
      ),
      facts: null,
    });
    expect(diffPaths(cardless(before), cardless(applied))).toEqual([]);
    const accessItem = await t.run(async (ctx) => (await ctx.db.get(accessFlag))?.status);
    expect(accessItem).toBe('open');

    // Real people then act on seeded content: a comment, a flag, a thumb.
    const real = t.withIdentity({ subject: 'user_author' });
    const blackIce = await t.run(
      async (ctx) =>
        (
          await ctx.db
            .query('reports')
            .withIndex('by_idempotency_key', (q) =>
              q.eq('idempotencyKey', 'seed-inbox:r-black-ice'),
            )
            .first()
        )?._id as Id<'reports'>,
    );
    await real.mutation(api.comments.create, { reportId: blackIce, body: 'Which launch?' });
    await real.mutation(api.contentFlags.flag, {
      targetType: 'report',
      targetId: blackIce,
      reason: 'other',
      note: 'Wrong lake?',
    });
    await real.mutation(api.ratings.rate, {
      targetType: 'report',
      targetId: blackIce,
      verdict: 'helpful',
    });
    // And a vote on the seed's pin, which earns the real voter points the clear must move back.
    const crack = await t.run(
      async (ctx) =>
        (
          await ctx.db
            .query('hazards')
            .withIndex('by_idempotency_key', (q) => q.eq('idempotencyKey', 'seed-inbox:h-crack'))
            .first()
        )?._id as Id<'hazards'>,
    );
    await real.mutation(api.hazardConfirmations.confirm, {
      hazardId: crack,
      verdict: 'still_there',
      via: 'app_open_nearby',
    });
    const voted = await t.run(
      async (ctx) => (await ctx.db.get(people[0] as Id<'profiles'>))?.reputationPoints,
    );
    const was = (before.profiles as { reputationPoints: number }[])[0]?.reputationPoints ?? 0;
    expect(voted).toBeGreaterThan(was);

    await runClear(t);
    await crons(t);
    // After the clear: every real row as it was — their comment and flag on seeded content went
    // with it (by design), and the counter the comment moved moved back.
    expect(diffPaths(before, await realRows(t, people))).toEqual([]);
  });
  test('a body the operator moves through the seeded Inbox is re-derived by the clear, a later real ruling stands, and a second apply files nothing on another body', async () => {
    const t = harness();
    await devWorld(t);
    // A second dormant body, so a role resolved from live state would move to it.
    const second = await body(t, 'Second Sleepy Pond', 44.15, -72.45, 1);
    await t.run((ctx) =>
      patchBody(ctx, second, {
        dormant: { since: Date.now() - 400 * 86_400_000, reason: 'inactive' },
      }),
    );
    await crons(t);
    const run = await runSeed(t);
    expect(run.failed).toEqual([]);
    const operator = t.withIdentity({ subject: OPERATOR });
    const [activate, morey, sleepy, other] = await t.run(async (ctx) => {
      const asks = await ctx.db.query('waterBodyRequests').collect();
      const bodies = await ctx.db.query('waterBodies').collect();
      const ask = asks.find((r) => r.kind === 'activate');
      const dormant = bodies.filter((b) => b.name.includes('Sleepy Pond')).map((b) => b._id);
      return [
        ask?._id,
        bodies.find((b) => b.name === 'Lake Morey')?._id,
        ask?.waterBodyId,
        dormant.find((id) => id !== ask?.waterBodyId),
      ];
    });
    if (!activate || !morey || !sleepy || !other) throw new Error('seed failed');
    // The operator uses the seeded Inbox: the activate ask approved wakes the real dormant body.
    await operator.mutation(api.corpusRequests.approve, { requestId: activate });
    // And rules a real body by hand, after the seed filed on it.
    await operator.mutation(api.waterBodies.setPublicAccess, {
      waterBodyId: morey,
      verdict: 'open',
      note: 'Town beach.',
    });
    await crons(t);
    // A second apply files nothing — no activate ask on the second dormant body.
    const again = await runSeed(t);
    expect(again.filed).toEqual([]);
    expect(
      await t.run(async (ctx) =>
        (await ctx.db.query('waterBodyRequests').collect()).filter((r) => r.waterBodyId === other),
      ),
    ).toEqual([]);

    await runClear(t);
    await crons(t);
    const after = await t.run(async (ctx) => ({
      morey: (await ctx.db.get(morey))?.publicAccess?.verdict ?? null,
      sleepyAsks: (
        await ctx.db
          .query('bodyLibraryRows')
          .withIndex('by_body', (q) => q.eq('waterBodyId', sleepy))
          .collect()
      ).map((r) => r.asks),
    }));
    // The hand ruling stands; the woken body's library row no longer counts the seed's asks.
    expect(after.morey).toBe('open');
    expect(after.sleepyAsks.every((n) => n === 0)).toBe(true);
  });
});

/** The merge-proof pair merged from the Inbox, as the operator would: the drawing's own lever. */
async function mergeProofPair(t: T) {
  const { itemId, survivorId, cove } = await t.run(async (ctx) => {
    const cove = (await ctx.db.query('waterBodies').collect()).find(
      (b) => b.name === 'Merge Proof Cove',
    );
    if (!cove) throw new Error('no merge-proof drawing');
    const member = await ctx.db
      .query('inboxItemMembers')
      .withIndex('by_source', (q) => q.eq('sourceTable', 'waterBodies').eq('sourceId', cove._id))
      .first();
    return {
      cove: cove._id,
      itemId: member?.itemId as Id<'inboxItems'>,
      survivorId: cove.duplicateCandidateIds?.[0] as Id<'waterBodies'>,
    };
  });
  const out = await t
    .withIdentity({ subject: OPERATOR })
    .mutation(api.inboxWrites.mergeDrawn, { itemId, survivorId });
  await settle(t);
  return { ...out, cove };
}

/** The tables the clear owns, against `before`: every one back (the anonymous counters aside). */
async function leftAfterClear(t: T, before: Record<string, number>) {
  const end = await counts(t);
  return Object.fromEntries(
    Object.entries(end)
      .filter(([k, n]) => n !== before[k] && !UNATTRIBUTED.has(k) && !COUNTS.has(k))
      .map(([k, n]) => [k, n - (before[k] ?? 0)]),
  );
}

/** The seed's whole life on dev with a merge in it, from a world of real people and bodies. */
async function mergedWorld() {
  const t = harness();
  await devWorld(t);
  const { people } = await realAround(t);
  await crons(t);
  const before = {
    counts: await counts(t),
    real: await realRows(t, people),
    tallies: await tallies(t),
  };
  const run = await runSeed(t);
  expect(run.failed).toEqual([]);
  await crons(t);
  const merged = await mergeProofPair(t);
  expect((await t.run((ctx) => ctx.db.get(merged.cove)))?.reviewStatus).toBe('merged');
  return { t, people, before, merged };
}

/** Clear to done, let dev's crons re-derive, and hold that nothing of the seed is left. */
async function clearsEverything(w: Awaited<ReturnType<typeof mergedWorld>>) {
  await runClear(w.t);
  await settle(w.t);
  await crons(w.t);
  expect(await leftAfterClear(w.t, w.before.counts)).toEqual({});
  expect(await tallies(w.t)).toEqual(w.before.tallies);
  expect(diffPaths(w.before.real, await realRows(w.t, w.people))).toEqual([]);
  expect((await runClear(w.t)).removed).toEqual({});
}

describe('the seed’s photos (board 2.7)', () => {
  /** Storage as it stands: every stored file, every file a photo row names, the ledger and attempts. */
  const storage = (t: T) =>
    t.run(async (ctx) => {
      const photos = await ctx.db.query('photos').collect();
      return {
        stored: (await ctx.db.system.query('_storage').collect())
          .map((f) => f._id as string)
          .sort(),
        named: [
          ...new Set(
            photos.flatMap((p) => [p.storageId, p.thumbStorageId]).filter((f) => f !== ''),
          ),
        ].sort(),
        photos: photos.length,
        ledger: (await ctx.db.query('photoFiles').collect()).length,
        attempts: (await ctx.db.query('photoRotations').collect()).map((a) => a.status),
      };
    });
  /** A real person, not from the seed, with a photo of their own (on no report). */
  const realPhoto = (t: T) =>
    t.run(async (ctx) => {
      const uploaderId = await ctx.db.insert('profiles', {
        clerkUserId: 'user_real_photographer',
        displayName: 'Real Photographer',
        username: 'realphotographer',
        driveTimePrefMinutes: 60,
        profileVisibility: 'public',
        notificationPrefs: PREFS,
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role: 'member',
        status: 'active',
        createdAt: Date.now(),
      } as never);
      const storageId = await ctx.storage.store(new Blob(['real full']));
      const thumbStorageId = await ctx.storage.store(new Blob(['real thumb']));
      const photoId = await ctx.db.insert('photos', {
        storageId,
        thumbStorageId,
        uploaderId,
        placeOnMap: false,
        moderationStatus: 'visible',
        createdAt: Date.now(),
      });
      return { uploaderId, photoId, files: [storageId as string, thumbStorageId as string] };
    });

  test('a report with four photos: one flagged, one hidden and moved, one withdrawn under its flag', async () => {
    const t = harness();
    await devWorld(t);
    const run = await runSeed(t);
    expect(run.failed).toEqual([]);
    const seen = await t.run(async (ctx) => {
      const report = await ctx.db
        .query('reports')
        .withIndex('by_idempotency_key', (q) => q.eq('idempotencyKey', seedKey('r-photos')))
        .unique();
      const photos = await Promise.all((report?.photoIds ?? []).map((id) => ctx.db.get(id)));
      const flags = await ctx.db.query('contentFlags').collect();
      const items = await ctx.db.query('inboxItems').collect();
      const members = await ctx.db.query('inboxItemMembers').collect();
      return Promise.all(
        photos.map(async (p) => {
          const flag = flags.find((f) => f.targetType === 'photo' && f.targetId === p?._id);
          const member = members.find((m) => m.sourceId === flag?._id);
          const item = items.find((i) => i._id === member?.itemId);
          const file = p ? await ctx.db.system.get(p.storageId as Id<'_storage'>) : null;
          const actions = await ctx.db
            .query('moderationActions')
            .withIndex('by_target', (q) => q.eq('targetType', 'photo').eq('targetId', p?._id ?? ''))
            .collect();
          return {
            caption: p?.caption,
            status: p?.moderationStatus,
            flag: flag?.status ?? null,
            item: item ? `${item.lane}:${item.facet}:${item.status}:${item.decision ?? ''}` : null,
            moved: (file?.contentType ?? '').includes('gli-rotation'),
            actions: actions.map((a) => a.action).sort(),
            purgeClock: p?.purgeAt !== undefined,
          };
        }),
      );
    });
    expect(seen).toEqual([
      {
        caption: SEED_PHOTO_CAPTIONS[0],
        status: 'visible',
        flag: null,
        item: null,
        moved: false,
        actions: [],
        purgeClock: false,
      },
      {
        caption: SEED_PHOTO_CAPTIONS[1],
        status: 'visible',
        flag: 'open',
        item: 'contentFlags:photos:open:',
        moved: false,
        actions: [],
        purgeClock: false,
      },
      {
        caption: SEED_PHOTO_CAPTIONS[2],
        status: 'hidden',
        flag: 'actioned',
        item: 'contentFlags:photos:decided:hidden',
        moved: true,
        actions: ['hide'],
        purgeClock: false,
      },
      {
        caption: SEED_PHOTO_CAPTIONS[3],
        status: 'removed',
        flag: 'open',
        item: 'contentFlags:photos:open:',
        moved: true,
        actions: ['author_delete'],
        purgeClock: true,
      },
    ]);
    // Storage holds exactly the files the rows name: nothing owed, every attempt reconciled.
    const now = await storage(t);
    expect(now.stored).toEqual(now.named);
    expect(now.photos).toBe(4);
    expect(now.ledger).toBe(0);
    expect(now.attempts.every((a) => a === 'reconciled')).toBe(true);
    expect(now.attempts.length).toBeGreaterThanOrEqual(2);
  });

  test('the clear takes every seed photo — files, ledger, attempts, flags, items, audit — and nothing of a real person’s', async () => {
    const t = harness();
    await devWorld(t);
    const real = await realPhoto(t);
    const before = await storage(t);
    await runSeed(t);
    // The legacy shape (before B01-5e): a real person's photo naming a seed photo's file — the file
    // stays with the row still naming it. And a seed photo owed a deletion (a `doomed` file).
    const { shared, owed } = await t.run(async (ctx) => {
      const seedPhotos = await ctx.db.query('photos').collect();
      const first = seedPhotos.find((p) => p.caption === SEED_PHOTO_CAPTIONS[0]);
      const second = seedPhotos.find((p) => p.caption === SEED_PHOTO_CAPTIONS[1]);
      if (!first || !second) throw new Error('no seed photos');
      const own = await ctx.storage.store(new Blob(['legacy thumb']));
      await ctx.db.insert('photos', {
        storageId: first.storageId,
        thumbStorageId: own,
        uploaderId: real.uploaderId,
        placeOnMap: false,
        moderationStatus: 'visible',
        createdAt: Date.now(),
      });
      const owed = await ctx.storage.store(new Blob(['owed']));
      await ctx.db.insert('photoFiles', {
        storageId: owed,
        state: 'doomed',
        photoId: second._id,
        createdAt: Date.now(),
        nextTryAt: Date.now() + 86_400_000,
        attempts: 1,
      });
      return { shared: [first.storageId, own as string], owed: owed as string };
    });
    await runClear(t);
    const after = await storage(t);
    // The real photo whole; the shared file kept with the real row; the owed file gone.
    expect(after.stored).toEqual([...before.stored, ...shared].sort());
    expect(after.stored).not.toContain(owed);
    expect(after.photos).toBe(2);
    expect(after.ledger).toBe(0);
    expect(after.attempts).toEqual([]);
    expect(await t.run((ctx) => ctx.db.get(real.photoId))).not.toBeNull();
    const left = await t.run(async (ctx) => ({
      flags: (await ctx.db.query('contentFlags').collect()).filter((f) => f.targetType === 'photo'),
      actions: (await ctx.db.query('moderationActions').collect()).filter(
        (a) => a.targetType === 'photo',
      ),
      photoItems: (await ctx.db.query('inboxItems').collect()).filter((i) => i.facet === 'photos'),
    }));
    expect(left).toEqual({ flags: [], actions: [], photoItems: [] });
  });

  test('a parked rotation (its attempt ended, unreconciled, a day old): the clear reconciles it now, never waits for the cron', async () => {
    const t = harness();
    await devWorld(t);
    await runSeed(t);
    await t.run(async (ctx) => {
      const p = (await ctx.db.query('photos').collect()).find(
        (x) => x.caption === SEED_PHOTO_CAPTIONS[0],
      );
      if (!p) throw new Error('no seed photo');
      for (const status of ['ended', 'running'] as const) {
        await ctx.db.insert('photoRotations', {
          photoId: p._id,
          startedAt: Date.now() - 86_400_000,
          sha256: [],
          scanFrom: Date.now() - 86_400_000,
          status,
        });
      }
    });
    // No call waits: each attempt past its action's lifetime is reconciled by the clear itself.
    for (let i = 0; i < 50; i++) {
      const a = await t.mutation(internal.inboxSeed.clear, {});
      expect(a).not.toHaveProperty('waiting');
      if (a.done) break;
    }
    expect(
      await t.run(async (ctx) => ({
        photos: (await ctx.db.query('photos').collect()).length,
        attempts: (await ctx.db.query('photoRotations').collect()).length,
      })),
    ).toEqual({ photos: 0, attempts: 0 });
  });

  test('sixty reconciled attempts and a parked purge: the clear takes every attempt and both Machinery rows', async () => {
    const t = harness();
    await devWorld(t);
    await runSeed(t);
    const photoId = await t.run(async (ctx) => {
      const p = (await ctx.db.query('photos').collect()).find(
        (x) => x.caption === SEED_PHOTO_CAPTIONS[0],
      );
      if (!p) throw new Error('no seed photo');
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert('photoRotations', {
          photoId: p._id,
          startedAt: Date.now() - 86_400_000 - i,
          sha256: [],
          scanFrom: Date.now(),
          status: 'reconciled',
        });
      }
      await recordFailure(ctx, 'photoPurge', p._id, 'Error', Date.now(), { park: true });
      await recordFailure(ctx, 'photoRotation', p._id, 'Error', Date.now(), { park: true });
      return p._id;
    });
    await runClear(t);
    const left = await t.run(async (ctx) => ({
      attempts: (await ctx.db.query('photoRotations').collect()).length,
      failures: (await ctx.db.query('jobFailures').collect())
        .filter((f) => f.key === photoId)
        .map((f) => f.job),
      photo: await ctx.db.get(photoId),
    }));
    expect(left).toEqual({ attempts: 0, failures: [], photo: null });
  });

  test('a rotation in flight: the clear waits for it and takes nothing of that photo, then takes it', async () => {
    const t = harness();
    await devWorld(t);
    await runSeed(t);
    const photoId = await t.run(async (ctx) => {
      const p = (await ctx.db.query('photos').collect()).find(
        (x) => x.caption === SEED_PHOTO_CAPTIONS[0],
      );
      if (!p) throw new Error('no seed photo');
      await ctx.db.insert('photoRotations', {
        photoId: p._id,
        startedAt: Date.now(),
        sha256: [],
        scanFrom: Date.now(),
        status: 'running',
      });
      return p._id;
    });
    // Called as the script calls it, until a call says it is waiting (the others' photos go first).
    const removed: string[] = [];
    let answer: {
      done: boolean;
      removed: Record<string, number>;
      waiting?: number;
      readyBy?: number;
    } | null = null;
    for (let i = 0; i < 50 && answer?.waiting === undefined; i++) {
      answer = await t.mutation(internal.inboxSeed.clear, {});
      removed.push(...Object.keys(answer.removed));
    }
    // Waiting only for a rotation really in flight, and saying when it must be over by.
    expect(answer).toMatchObject({ done: false, waiting: 1, removed: {} });
    const started = await t.run(async (ctx) => (await ctx.db.query('photoRotations').collect())[0]);
    expect(answer?.readyBy).toBe((started?.startedAt ?? 0) + ACTION_LIFETIME_MS);
    expect(await t.run((ctx) => ctx.db.get(photoId))).not.toBeNull();
    // Nothing of the seed's people went while it waited: the photos are swept first.
    expect(removed).not.toContain('profiles');
    expect(removed).not.toContain('reports');
    await t.run(async (ctx) => {
      for (const a of await ctx.db.query('photoRotations').collect()) {
        await ctx.db.patch(a._id, { status: 'reconciled' });
      }
    });
    await runClear(t);
    const after = await storage(t);
    expect(after).toEqual({ stored: [], named: [], photos: 0, ledger: 0, attempts: [] });
  });
});

describe('the clear finds everything the seed made, whatever was merged since (B01-5d)', () => {
  test('apply, merge the proof pair from the Inbox, clear: nothing of the seed remains', async () => {
    await clearsEverything(await mergedWorld());
  });

  test('apply, merge, apply again: nothing new is filed; then the clear takes it all', async () => {
    const w = await mergedWorld();
    const again = await runSeed(w.t);
    expect(again.failed).toEqual([]);
    expect(again.filed).toEqual([]);
    expect(again.last.ready).toEqual([]);
    // Every step still finds its row: none waits, none reads as impossible here.
    expect(again.last.waiting).toEqual([]);
    expect(again.last.unavailable).toEqual([]);
    await clearsEverything(w);
  });

  test('the proof pair fits the merge estimate with room: under half of every threshold', async () => {
    const t = harness();
    await devWorld(t);
    await realAround(t);
    await crons(t);
    expect((await runSeed(t)).failed).toEqual([]);
    const shares = await t.run(async (ctx) => {
      const cove = (await ctx.db.query('waterBodies').collect()).find(
        (b) => b.name === 'Merge Proof Cove',
      ) as Doc<'waterBodies'>;
      const survivor = (await ctx.db.get(
        cove.duplicateCandidateIds?.[0] as Id<'waterBodies'>,
      )) as Doc<'waterBodies'>;
      // As `mergeDrawn` asks it: both outlines count toward the geometry.
      const load = await mergeLoadOf(ctx, cove, survivor, { overlap: true });
      expect(load.tooBig).toBe(false);
      return Object.fromEntries(
        (Object.keys(THRESHOLDS) as (keyof typeof THRESHOLDS)[]).map((k) => [
          k,
          load.cost[k] / THRESHOLDS[k],
        ]),
      );
    });
    // The largest share of any threshold the pair uses — its margin is the rest.
    expect(Math.max(...Object.values(shares))).toBeLessThan(0.5);
  });

  // The unmerge is the undo of the merge's row (B01-5d's S4b inverse).
  test('apply, merge, unmerge, clear: nothing of the seed remains', async () => {
    const w = await mergedWorld();
    await w.t
      .withIdentity({ subject: OPERATOR })
      .mutation(api.undo.run, { actionId: w.merged.actionId, reason: 'Not the same water' });
    await settle(w.t);
    for (let pages = 0; pages < 50; pages++) {
      const next = (
        await w.t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())
      ).find((j) => j.state.kind === 'pending');
      if (!next) break;
      await settle(w.t);
    }
    expect((await w.t.run((ctx) => ctx.db.get(w.merged.cove)))?.reviewStatus).toBe('pending');
    await clearsEverything(w);
    // A whole seed applied, merged, unmerged and cleared: 5x headroom over its time when every
    // package's suite runs at once (CI's `pnpm test`, 6.9 s; under 1 s alone).
  }, 60_000);
});

describe('the merge-proof pair never reaches a real body (R10-E)', () => {
  test('a real body first among the drawing’s matches: the survivor side is unavailable, never filed', async () => {
    const t = harness();
    await devWorld(t);
    // An official lake around where the pair is drawn — official bodies rank first among matches.
    const center = await t.run(async (ctx) => {
      const caspian = (await ctx.db.query('waterBodies').collect()).find(
        (b) => b.name === 'Caspian Lake',
      ) as Doc<'waterBodies'>;
      const p =
        caspian.representativePoint ?? representativePoint(caspian.polygon as unknown as Polygon);
      return offset(p, 6_000, 6_000);
    });
    // The drawing's own water, as an official catalog lake: a near-certain match, and official.
    const ring = loopPath(center, 240).coordinates as [number, number][];
    const lats = ring.map((c) => c[1]);
    const lngs = ring.map((c) => c[0]);
    await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [
        {
          source: 'osm',
          states: ['VT'],
          externalId: 'way/RealPond',
          osmId: 'way/RealPond',
          name: 'Real Pond',
          type: 'lakePond',
          polygon: { type: 'Polygon', coordinates: [ring] },
          bbox: {
            minLat: Math.min(...lats),
            maxLat: Math.max(...lats),
            minLng: Math.min(...lngs),
            maxLng: Math.max(...lngs),
          },
          centroid: center,
          surfaceAreaSqM: 180_000,
        },
      ],
    });
    const real = (await t.run((ctx) => ctx.db.query('waterBodies').collect())).find(
      (b) => b.name === 'Real Pond',
    )?._id as Id<'waterBodies'>;
    await crons(t);
    expect((await runSeed(t)).failed).toEqual([]);
    // Ranked first among the drawing's matches (as an official lake over the same water can be): the
    // plan must not take it for the seed's own survivor.
    await t.run(async (ctx) => {
      const cove = (await ctx.db.query('waterBodies').collect()).find(
        (b) => b.name === 'Merge Proof Cove',
      ) as Doc<'waterBodies'>;
      await ctx.db.patch(cove._id, {
        duplicateCandidateIds: [real, ...(cove.duplicateCandidateIds ?? [])],
      });
    });
    const run = await runSeed(t);
    expect(run.failed).toEqual([]);
    expect(run.filed).toEqual([]);
    const blocked = run.last.unavailable.filter((u) => u.key.startsWith('mp-'));
    expect(blocked.length).toBeGreaterThan(0);
    // Each blocked for the reason, or for a step that is.
    expect(blocked.some((u) => /a real body ranks first there/.test(u.missing))).toBe(true);
    for (const u of blocked) {
      expect(u.missing).toMatch(
        /a real body ranks first there|^mp-[a-z-]+, which can’?'?t be filed here$/,
      );
    }
    // Nothing of the seed's on the real body.
    const onReal = await t.run(async (ctx) => {
      const r = (await ctx.db.get(real)) as Doc<'waterBodies'>;
      return {
        bays: (await ctx.db.query('waterBodySubAreas').collect()).filter(
          (b) => b.waterBodyId === real,
        ).length,
        landmarks: (await ctx.db.query('bodyLandmarks').collect()).filter(
          (l) => l.waterBodyId === real,
        ).length,
        lists: [r.moderatorAliases ?? [], r.moderatorTownKeys ?? [], r.referenceLinks ?? []],
        favorites: (await ctx.db.query('waterBodyFavorites').collect()).filter(
          (f) => f.waterBodyId === real,
        ).length,
      };
    });
    expect(onReal).toEqual({ bays: 0, landmarks: 0, lists: [[], [], []], favorites: 0 });
  });

  test('a seed drawing merged into a real body: the clear stops before anything, and says which to unmerge', async () => {
    const t = harness();
    await devWorld(t);
    await crons(t);
    const run = await runSeed(t);
    expect(run.failed).toEqual([]);
    // The founder merges Morey East Bay into Lake Morey from the Inbox.
    const { itemId, lake } = await t.run(async (ctx) => {
      const bodies = await ctx.db.query('waterBodies').collect();
      const drawing = bodies.find((b) => b.name === 'Morey East Bay') as Doc<'waterBodies'>;
      const member = await ctx.db
        .query('inboxItemMembers')
        .withIndex('by_source', (q) =>
          q.eq('sourceTable', 'waterBodies').eq('sourceId', drawing._id),
        )
        .first();
      return {
        itemId: member?.itemId as Id<'inboxItems'>,
        lake: bodies.find((b) => b.name === 'Lake Morey')?._id as Id<'waterBodies'>,
      };
    });
    const { actionId } = await t
      .withIdentity({ subject: OPERATOR })
      .mutation(api.inboxWrites.mergeDrawn, { itemId, survivorId: lake });
    await settle(t);
    const before = await counts(t);
    await expect(t.mutation(internal.inboxSeed.clear, {})).rejects.toThrow(
      /Unmerge Morey East Bay from Lake Morey first/,
    );
    expect(await counts(t)).toEqual(before);
    expect(await t.query(internal.inboxSeed.clearPlan, {})).toHaveProperty([
      'blocked: unmerge Morey East Bay from Lake Morey first',
    ]);
    // Unmerged, the clear runs to the end.
    await t
      .withIdentity({ subject: OPERATOR })
      .mutation(api.undo.run, { actionId, reason: 'Clearing the seed' });
    await settle(t);
    expect((await runClear(t)).removed.profiles).toBe(8);
  });
});

describe('the seed refuses any deployment that is not an explicit dev (B07 §2.3)', () => {
  test.each([
    ['no tier', '', `https://${DEV_DEPLOYMENT}.convex.cloud`],
    ['production', 'production', 'https://diligent-guanaco-965.convex.cloud'],
    ['a misspelled tier', 'Dev', `https://${DEV_DEPLOYMENT}.convex.cloud`],
    ['dev, contradicted by production’s host', 'dev', 'https://diligent-guanaco-965.convex.cloud'],
  ])('%s', async (_, tier, url) => {
    const t = harness();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('DEPLOYMENT_TIER', tier);
    vi.stubEnv('CONVEX_CLOUD_URL', url);
    await expect(t.mutation(internal.inboxSeed.ensurePeople, { apply: true })).rejects.toThrow(
      SEED_DEV_ONLY,
    );
    await expect(t.query(internal.inboxSeed.state, {})).rejects.toThrow(SEED_DEV_ONLY);
    await expect(t.mutation(internal.inboxSeed.clear, {})).rejects.toThrow(SEED_DEV_ONLY);
    await expect(t.query(internal.inboxSeed.clearPlan, {})).rejects.toThrow(SEED_DEV_ONLY);
    await expect(
      t.mutation(internal.inboxSeed.ensureActivity, {
        person: 'ada',
        key: 'x',
        path: {
          type: 'LineString',
          coordinates: [
            [0, 0],
            [1, 1],
          ],
        },
        startTime: 0,
      }),
    ).rejects.toThrow(SEED_DEV_ONLY);
    expect(await t.run((ctx) => ctx.db.query('profiles').collect())).toEqual([]);
  });

  test('a drawing over known water, which no skater can make, is the seed’s on dev alone', async () => {
    const t = harness();
    await t.mutation(internal.inboxSeed.ensurePeople, { apply: true });
    const activityId = await t.mutation(internal.inboxSeed.ensureActivity, {
      person: 'ada',
      key: 'over',
      path: loopPath({ lat: 43.9, lng: -72.15 }, 180),
      startTime: 0,
    });
    const draw = () =>
      t.mutation(internal.inboxSeed.drawOverKnown, { person: 'ada', name: 'East Bay', activityId });
    vi.stubEnv('DEPLOYMENT_TIER', 'production');
    await expect(draw()).rejects.toThrow(SEED_DEV_ONLY);
    vi.stubEnv('DEPLOYMENT_TIER', 'dev');
    await t.run(async (ctx) => {
      for (const p of await ctx.db.query('profiles').collect()) await ctx.db.delete(p._id);
    });
    await expect(draw()).rejects.toThrow(/No profile for ada yet/);
    expect(await t.run((ctx) => ctx.db.query('waterBodies').collect())).toEqual([]);
  });
});

/** A fake person's place in the cast, by display name — the order `ensurePeople` walks them in. */
const SEED_ORDER = (name: string) => SEED_CAST.findIndex((p) => p.displayName === name);

describe('ensurePeople', () => {
  test('a dry run says who it would create and writes nothing; applied twice, the second creates no one', async () => {
    const t = harness();
    const dry = await t.mutation(internal.inboxSeed.ensurePeople, {});
    expect(dry).toMatchObject({ applied: false, existing: [] });
    expect(dry.created).toHaveLength(8);
    expect(await t.run((ctx) => ctx.db.query('profiles').collect())).toEqual([]);
    await t.mutation(internal.inboxSeed.ensurePeople, { apply: true });
    const second = await t.mutation(internal.inboxSeed.ensurePeople, { apply: true });
    expect(second.created).toEqual([]);
    expect(second.existing).toHaveLength(8);
    const people = await t.run((ctx) => ctx.db.query('profiles').collect());
    expect(people).toHaveLength(8);
    for (const p of people) {
      expect(p.clerkUserId.startsWith('seed_inbox_')).toBe(true);
      expect(Object.values(p.notificationPrefs).every((on) => on === false)).toBe(true);
      expect(p.channelPrefs).toEqual({ push: false, email: false });
      expect(p.email).toBeUndefined();
      // Routed as an account through the way in, not by the retired acknowledgment (D295).
      expect(p).toMatchObject({
        termsVersion: TERMS.version,
        knowBeforeYouGoVersion: KNOW_BEFORE_YOU_GO.version,
      });
      expect(p.termsAcceptedAt).toBe(p.knowBeforeYouGoAt);
      expect(p.riskAckVersion).toBeUndefined();
      expect(p.welcomeStep).toBeUndefined();
    }
    // No record: these people never accepted anything.
    expect(await t.run((ctx) => ctx.db.query('consentRecords').collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('peopleRows').collect())).toHaveLength(8);
    expect(await t.run((ctx) => ctx.db.query('pushTokens').collect())).toEqual([]);
  });

  test('a cast name the name rule refuses is refused on a dry run too, before anything is written', async () => {
    const t = harness();
    const ada = SEED_CAST[0] as { displayName: string };
    const was = ada.displayName;
    // Its last name keeps the "Test-" rule; its given name has no letter in it.
    ada.displayName = '- Test-Lindqvist';
    try {
      await expect(t.mutation(internal.inboxSeed.ensurePeople, {})).rejects.toThrow(
        '- Test-Lindqvist: not a given and family name',
      );
      await expect(t.mutation(internal.inboxSeed.ensurePeople, { apply: true })).rejects.toThrow(
        'not a given and family name',
      );
    } finally {
      ada.displayName = was;
    }
    expect(await t.run((ctx) => ctx.db.query('profiles').collect())).toEqual([]);
  });

  test('every toggle core knows is off for a fake person — a key core adds is off by construction', async () => {
    const t = harness();
    await t.mutation(internal.inboxSeed.ensurePeople, { apply: true });
    const people = await t.run((ctx) => ctx.db.query('profiles').collect());
    expect(people).toHaveLength(8);
    for (const p of people) {
      // Exactly core's keys, each off: a key core lists that the seed doesn't write fails here.
      expect(p.notificationPrefs).toEqual(
        Object.fromEntries(NOTIFICATION_PREF_KEYS.map((k) => [k, false])),
      );
    }
  });

  test('a re-apply puts a drifted fake person back to all off; dry, it says so and writes nothing', async () => {
    const t = harness();
    await t.mutation(internal.inboxSeed.ensurePeople, { apply: true });
    const [first, second, third] = await t.run((ctx) => ctx.db.query('profiles').collect());
    if (!first || !second || !third) throw new Error('no fake people');
    await t.run(async (ctx) => {
      // A backfill's default (dev's eight, after #172), a channel switched on, another toggle on.
      await ctx.db.patch(first._id, {
        notificationPrefs: { ...first.notificationPrefs, moderatorDecision: true },
      });
      await ctx.db.patch(second._id, { channelPrefs: { push: true, email: false } });
      await ctx.db.patch(third._id, {
        notificationPrefs: { ...third.notificationPrefs, reportRated: true },
      });
    });
    // A key never written can no longer be stored (required since B01-5d's narrowing); the check
    // stays tolerant of one all the same.
    const { moderatorDecision: _gone, ...older } = third.notificationPrefs;
    expect(prefsDrifted({ ...third, notificationPrefs: older as never })).toBe(true);
    const dry = await t.mutation(internal.inboxSeed.ensurePeople, {});
    expect(dry.corrected).toEqual(
      [first.displayName, second.displayName, third.displayName].sort(
        (a, b) => SEED_ORDER(a) - SEED_ORDER(b),
      ),
    );
    expect((await t.run((ctx) => ctx.db.get(first._id)))?.notificationPrefs.moderatorDecision).toBe(
      true,
    );
    const applied = await t.mutation(internal.inboxSeed.ensurePeople, { apply: true });
    expect(applied.corrected).toEqual(dry.corrected);
    for (const p of await t.run((ctx) => ctx.db.query('profiles').collect())) {
      expect(prefsDrifted(p)).toBe(false);
      expect(p.notificationPrefs).toEqual(PREFS_OFF);
      expect(p.channelPrefs).toEqual({ push: false, email: false });
    }
    expect((await t.mutation(internal.inboxSeed.ensurePeople, { apply: true })).corrected).toEqual(
      [],
    );
  });

  test('asked about the operator, it answers their role and status — or null — and writes nothing', async () => {
    const t = harness();
    await devWorld(t);
    const out = await t.mutation(internal.inboxSeed.ensurePeople, { operator: OPERATOR });
    expect(out.operator).toEqual({ role: 'admin', status: 'active' });
    expect(
      (await t.mutation(internal.inboxSeed.ensurePeople, { operator: 'user_nobody' })).operator,
    ).toBeNull();
    expect('operator' in (await t.mutation(internal.inboxSeed.ensurePeople, {}))).toBe(false);
    const fake = (await t.run((ctx) => ctx.db.query('profiles').collect())).filter((p) =>
      p.clerkUserId.startsWith('seed_inbox_'),
    );
    expect(fake).toEqual([]);
  });

  test('names resolve through the library rows, not a full-text search over outlines', async () => {
    const t = harness();
    await devWorld(t);
    // The search index finds nothing for Mascoma Lake any more; its library row still names it.
    await t.run(async (ctx) => {
      const mascoma = (await ctx.db.query('waterBodies').collect()).find(
        (b) => b.name === 'Mascoma Lake',
      );
      if (mascoma) await ctx.db.patch(mascoma._id, { searchText: 'zzz' });
    });
    await t.mutation(internal.inboxSeed.ensurePeople, { apply: true });
    const s = (await t.query(internal.inboxSeed.state, {})) as SeedState;
    expect(s.bodies.find((b) => b.role === 'mascoma')?.name).toBe('Mascoma Lake');
  });

  test('a body the deployment lacks makes its steps unavailable, never waiting for ever', async () => {
    const t = harness();
    await t.mutation(internal.inboxSeed.ensurePeople, { apply: true });
    const s = (await t.query(internal.inboxSeed.state, {})) as SeedState;
    // Only what waits on a step that is ready here: the bug ticket's note and reply (B01-5f).
    expect(s.waiting.map((w) => [w.key, w.on])).toEqual([
      ['t-bug-note', 't-bug'],
      ['t-bug-reply', 't-bug'],
    ]);
    // The photos need no body (their report does): ready anywhere.
    expect(s.ready.map((c) => c.key)).toEqual([
      'f-person',
      'ph-1',
      'ph-2',
      'ph-3',
      'ph-4',
      't-bug',
      't-safety',
      't-other',
      't-feedback',
    ]);
    expect(s.unavailable.length).toBeGreaterThan(40);
    expect(s.bodies.every((b) => b.name === null)).toBe(true);
  });
});
