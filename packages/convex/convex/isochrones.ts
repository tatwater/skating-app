/**
 * Drive-time isochrone computation (Phase 04, decision #2). Turns a user's PRIVATE `homeCoord` (D11)
 * into the cached band geometry every drive-time read consumes: the 30/60-min **ORS isochrone
 * polygons** and the 90-min **crow-flies `outerRadiusMeters`** fallback (hosted ORS caps isochrones at
 * 60 min). `homeCoord` never leaves the server — only the derived polygons + radius are stored.
 *
 * Recompute is an **action** because it makes an outbound HTTP call to OpenRouteService (needs the
 * `ORS_API_KEY` env var); it reads the home via an internal query and writes bands via an internal
 * mutation, since actions have no direct db access. Scheduled from `profiles.setHome` on home change
 * (D18), not per read. The outer radius is computed locally (no API), so the 90 band still works even
 * if ORS is unreachable.
 *
 * **A recompute that fails says so, and is tried again** (D514). Every number is core's `ISOCHRONES`.
 * The loop, which holds two promises (each has a property test):
 *
 * - **A day never asks for more than `perDay`**, whoever asks. {@link beginRecompute} allows and counts
 *   a request in one transaction, before it is sent.
 * - **Everyone whose zones failed is asked for again within a bounded number of days.** A failure is a
 *   `jobFailures` row (`driveTimeZones`, keyed by profile id; a class, never a place), and the daily
 *   retry takes rows by `lastFailedAt`, oldest first, parked or not. Only a request really sent moves a
 *   row to the back: one the day had no room for keeps its place, so whoever has waited longest is
 *   always next, and `keptForDailyRetry` are asked for every day whatever else spent it.
 *
 * What happens to one failure:
 *
 * 1. {@link storeBands} keeps the polygons already drawn from the same origin, drops any drawn from
 *    another, and records it. The first two in a row get a quick retry, unless the service's own quota
 *    is spent; the third parks it, so Health shows it red.
 * 2. A quick retry, or the daily one ({@link askAgainDaily}), names the row and the `lastFailedAt` it
 *    saw. If either has changed, something else has asked since, and it does nothing.
 * 3. The row goes when zones are stored, when there is no longer anywhere to draw from, and when the
 *    person changes where that is ({@link askForZones}), which asks afresh.
 *
 * An action can be killed at any point, a deploy say. Before its request, the row still has its place;
 * after, it goes to the back, and the daily retry comes round to it. A first recompute has no row yet,
 * so {@link checkZones} runs after each and records one that never finished.
 *
 * Settings reads where a person's zones stand off their own profile (core's `driveTimeZones`).
 * {@link recomputeMissing} is the by-hand run for everyone who has an origin and no zones.
 */

import {
  type DriveTimeBands,
  driveOrigin,
  driveTimeZones,
  ISOCHRONE_METERS,
  ISOCHRONES,
  type IsochroneAsker,
  isochroneRefusal,
  keptForDailyRetry,
  ORS_BAND_RANGES_SEC,
  ORS_ISOCHRONE_URL,
  type OrsIsochroneResponse,
  outerBandRadiusMeters,
  parseOrsIsochrones,
  viewerDriveTime,
} from '@skating/core';
import {
  CONVEX_ARRAY_LIMIT,
  maxArrayLength,
  simplifyForStorage,
} from '@skating/core/polygonStorage';
import { type Infer, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from './_generated/server';
import { ORS_PROVIDER, recordApiCall } from './lib/apiMeter';
import { isochronesSpent } from './lib/limits';
import { DOC_MAX, errorClassOf } from './lib/readBudget';
import { clearFailure, failureOf, recordFailure, runItem } from './lib/recurringWork';
import { geoJson, latLng } from './lib/validators';

/** The 90-min band has no ORS polygon (60-min cap), so it's a uniform crow-flies radius (decision #2). */
const OUTER_BAND_MINUTES = 90;

/** The service's own word that its quota for the day is spent. */
const QUOTA_REFUSED = 'Http403';

/**
 * The classes of a request never sent, for want of room in the day (`isochroneRefusal`). Not a failed
 * try: a row that has one keeps its place and its count.
 */
const HELD = { dayLine: 'DayLine', quotaSpent: 'QuotaSpent' } as const;
const isHeld = (errorClass: string | undefined) =>
  errorClass === HELD.dayLine || errorClass === HELD.quotaSpent;

/** The failure a retry is for, and its `lastFailedAt` when the retry was scheduled. */
const retryOfValidator = v.object({ id: v.id('jobFailures'), failedAt: v.number() });

/** What {@link beginRecompute} answers. */
type Begun = {
  /**
   * False when there is nothing to do: the failure a retry was for has been tried since, or is gone, or
   * the recovery run came to someone who has their zones by now.
   */
  stands: boolean;
  /** Where to draw from now: the travel base while it's in force, else home; `null` with neither. */
  origin: { lat: number; lng: number } | null;
  /** Why the request may not be sent, if it may not. */
  refusal: 'quotaSpent' | 'dayLine' | null;
};

/**
 * **Begin one recompute**: where a person's bands should be drawn from right now (`driveOrigin`, B03
 * §11), and whether one more request may be sent for them today. If it may, it is counted here, so two
 * at once can't both take the day's last one: a request is only ever sent once this has counted it.
 * Internal: the coordinate never reaches a client, and the meter is a count, never a place or a person.
 *
 * - `send` is false when there is no key to send it with: nothing is counted.
 * - A retry gives the failure it is for as it saw it. A row that has moved on since was
 *   tried by something else (the daily retry run twice, say), and isn't asked for twice.
 * - The recovery run asks `onlyIfMissing`: the page it found someone on may be minutes old, and one
 *   whose zones came since isn't asked for again, nor put on record if that would have failed.
 * - The person's failure row, if there is one, is stamped as tried now, which puts it at the back of
 *   the daily retry's queue even if this action is killed before it can say how it went.
 */
export const beginRecompute = internalMutation({
  args: {
    userId: v.id('profiles'),
    asker: v.union(v.literal('person'), v.literal('retry'), v.literal('dailyRetry')),
    send: v.boolean(),
    retryOf: v.optional(retryOfValidator),
    onlyIfMissing: v.optional(v.boolean()),
  },
  returns: v.object({
    stands: v.boolean(),
    origin: v.union(latLng, v.null()),
    refusal: v.union(v.literal('quotaSpent'), v.literal('dayLine'), v.null()),
  }),
  handler: async (ctx, { userId, asker, send, retryOf, onlyIfMissing }): Promise<Begun> => {
    const now = Date.now();
    if (
      retryOf !== undefined &&
      (await ctx.db.get(retryOf.id))?.lastFailedAt !== retryOf.failedAt
    ) {
      return { stands: false, origin: null, refusal: null };
    }
    const profile = await ctx.db.get(userId);
    if (onlyIfMissing === true && (profile === null || !lacksZones(profile, now))) {
      return { stands: false, origin: null, refusal: null };
    }
    const origin = (profile && driveOrigin(profile, now)) ?? null;
    if (origin === null || !send) return { stands: true, origin, refusal: null };
    const spent = await isochronesSpent(ctx, now);
    const refusal = isochroneRefusal(asker, spent);
    if (refusal !== null) return { stands: true, origin, refusal };
    const daily = asker === 'dailyRetry' ? 1 : 0;
    if (daily === 1) await recordApiCall(ctx, ISOCHRONE_METERS.byDailyRetry, 1, now);
    await recordApiCall(ctx, ORS_PROVIDER, 1, now, {
      before: keptForDailyRetry(spent.byDailyRetry),
      after: keptForDailyRetry(spent.byDailyRetry + daily),
    });
    const row = await failureOf(ctx, 'driveTimeZones', userId);
    if (row !== null) {
      await ctx.db.patch(row._id, { lastFailedAt: Math.max(now, row.lastFailedAt + 1) });
    }
    return { stands: true, origin, refusal: null };
  },
});

/** What {@link storeBands} did. `moved`: the answer was for an origin, or a failure, since left. */
type Stored = 'ready' | 'failed' | 'cleared' | 'moved';

/**
 * Store the freshly computed bands on the profile (internal), stamped with the `origin` they were
 * drawn from. Clearing (no origin) passes all-undefined, which drops the cached geometry so every
 * lake reads band `null` again.
 *
 * **A late answer for a place the skater has left is dropped.** The recompute reads the origin, then
 * waits on ORS; if the base was set, cleared or ran out meanwhile, the polygons it brings back are
 * for the old place, and the later recompute (the one that change scheduled) is the one that should
 * land. Comparing against the origin *now* makes the two orders of arrival end in the same state.
 *
 * **With `failure`** (the recompute's error class) the polygons are missing, or one of them is. What
 * was already drawn from this same origin stays, with whatever did come over it; polygons drawn from
 * another are dropped. The origin and the 90 band's radius are stored either way, which is how a read
 * tells "couldn't" from "not yet" (core's `driveTimeZones`). The failure is recorded and its next try
 * scheduled here, so the profile, the record and the retry never disagree.
 */
export const storeBands = internalMutation({
  args: {
    userId: v.id('profiles'),
    origin: v.optional(latLng),
    band30: v.optional(geoJson),
    band60: v.optional(geoJson),
    outerRadiusMeters: v.optional(v.number()),
    computedAt: v.number(),
    failure: v.optional(v.string()),
    /** The failure this try was for. */
    retryOf: v.optional(v.id('jobFailures')),
    byDailyRetry: v.optional(v.boolean()),
  },
  handler: async (ctx, args): Promise<Stored> => {
    const now = Date.now();
    // Nothing more is asked for on our own account for a while (`refusedForMs`), whoever this was for.
    if (args.failure === QUOTA_REFUSED) {
      await recordApiCall(ctx, ISOCHRONE_METERS.refused, 1, now);
    }
    const profile = await ctx.db.get(args.userId);
    if (!profile) {
      await clearFailure(ctx, 'driveTimeZones', args.userId);
      return 'cleared';
    }
    const current = driveOrigin(profile, now);
    const sameOrigin =
      current === undefined || args.origin === undefined
        ? current === args.origin
        : current.lat === args.origin.lat && current.lng === args.origin.lng;
    if (!sameOrigin) return 'moved';
    // Another recompute settled the failure this try was for: its word stands.
    if (
      args.failure !== undefined &&
      args.retryOf !== undefined &&
      (await ctx.db.get(args.retryOf)) === null
    ) {
      return 'moved';
    }
    // Only ever polygons stamped with today's origin (`viewerDriveTime`), so never the old place's.
    const held: DriveTimeBands =
      args.failure === undefined ? {} : viewerDriveTime(profile, now).bands;
    const band30 = args.band30 ?? held.band30;
    const band60 = args.band60 ?? held.band60;
    await ctx.db.patch(args.userId, {
      cachedIsochrones:
        band30 !== undefined || band60 !== undefined
          ? {
              ...(band30 !== undefined ? { band30: band30 as never } : {}),
              ...(band60 !== undefined ? { band60: band60 as never } : {}),
            }
          : undefined,
      cachedIsochronesOrigin: args.origin,
      outerRadiusMeters: args.outerRadiusMeters,
      cachedIsochronesAt: args.computedAt,
    });
    if (args.failure !== undefined) {
      await recordZonesFailure(ctx, profile._id, args.failure, now, args);
      return 'failed';
    }
    await clearFailure(ctx, 'driveTimeZones', args.userId);
    return args.origin === undefined ? 'cleared' : 'ready';
  },
});

/**
 * One failed try, recorded by the rule, and its quick retry scheduled while it isn't parked. A
 * recompute that is no retry (a new home, a base set or over, the by-hand run) starts the count again:
 * what failed before was for another place, or another day. Its new row also ends the old one's
 * retries, which look for theirs. A quota spent for the day waits for the daily retry instead.
 *
 * One that was never sent leaves the row it has as it was: its place in the queue is by its last real
 * try, and moving it back would let those the day has room for go first every time. Without a row it
 * gets one, or the daily retry would never know of it.
 */
async function recordZonesFailure(
  ctx: MutationCtx,
  userId: Id<'profiles'>,
  errorClass: string,
  now: number,
  { retryOf, byDailyRetry }: { retryOf?: Id<'jobFailures'>; byDailyRetry?: boolean },
): Promise<void> {
  if (isHeld(errorClass) && (await failureOf(ctx, 'driveTimeZones', userId)) !== null) return;
  if (retryOf === undefined) await clearFailure(ctx, 'driveTimeZones', userId);
  await recordFailure(ctx, 'driveTimeZones', userId, errorClass, now, {
    ...(byDailyRetry === true ? { byDailyRetry: true } : {}),
  });
  const row = (await failureOf(ctx, 'driveTimeZones', userId)) as Doc<'jobFailures'>;
  if (row.parkedAt !== undefined || isHeld(errorClass) || errorClass === QUOTA_REFUSED) return;
  const [first, second] = ISOCHRONES.retryWaitsMs;
  const wait = (row.attempts === 1 ? first : second) * (1 + Math.random() * ISOCHRONES.retryJitter);
  await ctx.scheduler.runAfter(wait, internal.isochrones.recompute, {
    userId,
    retryOf: { id: row._id, failedAt: row.lastFailedAt },
  });
}

type Band = NonNullable<DriveTimeBands['band30']>;

/**
 * A band as Convex can hold it. A road-shaped outline can run past the most points an array holds, and
 * the same home draws the same outline every time, so one left as it came would fail for good. Only
 * such a one is simplified, by a few meters; `undefined` if it still doesn't fit (too many holes).
 */
function storableBand(band: Band): Band | undefined {
  if (maxArrayLength(band) <= CONVEX_ARRAY_LIMIT) return band;
  const simpler = simplifyForStorage(band);
  return maxArrayLength(simpler) <= CONVEX_ARRAY_LIMIT ? simpler : undefined;
}

/** The bands that can be stored, each by {@link storableBand}. */
function fitted({ band30, band60 }: DriveTimeBands): { band30?: Band; band60?: Band } {
  const b30 = band30 && storableBand(band30);
  const b60 = band60 && storableBand(band60);
  return {
    ...(b30 !== undefined ? { band30: b30 } : {}),
    ...(b60 !== undefined ? { band60: b60 } : {}),
  };
}

/** What ORS answered: the bands that came, and, unless both did, the class of what went wrong. */
type OrsAnswer = { band30?: unknown; band60?: unknown; failure?: string };

/**
 * Call ORS for the 30/60-min isochrones around `origin`, once {@link beginRecompute} has counted it: a
 * request that then fails still counts, since what the quota counts is what was asked. Every way of
 * not getting both bands is a `failure`: `Http<status>` (a 403 is the day's quota spent), `TimedOut`,
 * `Unreachable` for one that never connected, the error's class for an answer that couldn't be read,
 * `BandsMissing` for a 200 without both polygons, `ArrayTooLong` for one Convex can't hold
 * ({@link storableBand}); the other band still comes.
 */
async function fetchOrsBands(
  apiKey: string,
  origin: { lat: number; lng: number },
): Promise<OrsAnswer> {
  let answered = false;
  try {
    const res = await fetch(ORS_ISOCHRONE_URL, {
      method: 'POST',
      headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        locations: [[origin.lng, origin.lat]],
        range: [ORS_BAND_RANGES_SEC.band30, ORS_BAND_RANGES_SEC.band60],
        range_type: 'time',
      }),
      signal: AbortSignal.timeout(ISOCHRONES.timeoutMs),
    });
    answered = true;
    if (!res.ok) {
      console.warn(`ORS isochrone request failed: ${res.status}`);
      return { failure: `Http${res.status}` };
    }
    const bands = parseOrsIsochrones((await res.json()) as OrsIsochroneResponse);
    const fit = fitted(bands);
    if (fit.band30 !== undefined && fit.band60 !== undefined) return fit;
    const failure =
      bands.band30 === undefined || bands.band60 === undefined ? 'BandsMissing' : 'ArrayTooLong';
    // Which one, for whoever follows the class to the logs: never where it was drawn from.
    const lacking = (['band30', 'band60'] as const).filter((band) => fit[band] === undefined);
    console.warn(`ORS isochrone answer without a usable ${lacking.join(' or ')}: ${failure}`);
    return { ...fit, failure };
  } catch (err) {
    console.warn('ORS isochrone request threw', err);
    const timedOut = (err as { name?: unknown } | null)?.name === 'TimeoutError';
    return { failure: timedOut ? 'TimedOut' : answered ? errorClassOf(err) : 'Unreachable' };
  }
}

/**
 * One recompute's outcome: {@link storeBands}', with the class of a failure; `notNeeded` when
 * {@link beginRecompute} found nothing to do.
 */
type Recomputed = { outcome: Stored | 'notNeeded'; failure?: string };

/** Which retry a recompute is, if it is one, and whether it is only for someone still without zones. */
type Retry = {
  retryOf?: Infer<typeof retryOfValidator>;
  byDailyRetry?: boolean;
  onlyIfMissing?: boolean;
};

/** {@link recompute}'s body, which {@link recomputeMissing} runs for one person after another. */
async function recomputeOne(
  ctx: ActionCtx,
  userId: Id<'profiles'>,
  asker: IsochroneAsker,
  { retryOf, byDailyRetry, onlyIfMissing }: Retry = {},
): Promise<Recomputed> {
  const apiKey = process.env.ORS_API_KEY;
  const { stands, origin, refusal }: Begun = await ctx.runMutation(
    internal.isochrones.beginRecompute,
    {
      userId,
      asker,
      send: Boolean(apiKey),
      ...(retryOf !== undefined ? { retryOf } : {}),
      ...(onlyIfMissing !== undefined ? { onlyIfMissing } : {}),
    },
  );
  if (!stands) return { outcome: 'notNeeded' };
  const computedAt = Date.now();
  if (!origin) {
    const outcome: Stored = await ctx.runMutation(internal.isochrones.storeBands, {
      userId,
      computedAt,
    });
    return { outcome };
  }
  let answer: OrsAnswer;
  if (refusal !== null) answer = { failure: HELD[refusal] };
  else if (apiKey) answer = await fetchOrsBands(apiKey, origin);
  else {
    console.warn('ORS_API_KEY not set — skipping isochrone polygons (90-min radius still applies)');
    answer = { failure: 'NoKey' };
  }
  const { failure, ...bands } = answer;
  const place = {
    userId,
    origin,
    outerRadiusMeters: outerBandRadiusMeters(OUTER_BAND_MINUTES),
    computedAt,
    ...(retryOf !== undefined ? { retryOf: retryOf.id } : {}),
    ...(byDailyRetry !== undefined ? { byDailyRetry } : {}),
  };
  const stored = await runItem<Stored>(ctx, internal.isochrones.storeBands, {
    ...place,
    ...bands,
    ...(failure !== undefined ? { failure } : {}),
  });
  if (stored.ok) return { outcome: stored.value, ...(failure !== undefined ? { failure } : {}) };
  // Polygons Convex won't hold all the same: a failure like any other, recorded without them.
  const outcome: Stored = await ctx.runMutation(internal.isochrones.storeBands, {
    ...place,
    failure: stored.errorClass,
  });
  return { outcome, failure: stored.errorClass };
}

/**
 * Recompute + cache a user's drive-time bands (decision #2). Reads the origin (home, or the travel
 * base while it's in force); if neither, clears the cache. Otherwise computes the local crow-flies
 * `outerRadiusMeters` (always) and asks ORS for the 30/60 polygons; without them the outer radius
 * still gives a usable 90 band, and the failure is recorded and tried again ({@link storeBands}).
 * Scheduled ({@link askForZones}) by `setHome`, `setTravelBase`/`clearTravelBase`, and once at a base's
 * `until`, so the bands come home on their own; and, with `retryOf`, by a failure and the daily retry.
 */
export const recompute = internalAction({
  args: {
    userId: v.id('profiles'),
    retryOf: v.optional(retryOfValidator),
    byDailyRetry: v.optional(v.boolean()),
  },
  handler: async (ctx, { userId, ...retry }): Promise<void> => {
    const asker =
      retry.byDailyRetry === true ? 'dailyRetry' : retry.retryOf !== undefined ? 'retry' : 'person';
    await recomputeOne(ctx, userId, asker, retry);
  },
});

/**
 * **Ask for a person's zones** at `at`: what every change to where they're drawn from schedules. The
 * recompute, and {@link checkZones} after it. A failure on record was for the place being left, so it
 * goes, and its retries with it. Returns the recompute's id, for a caller that may cancel it.
 */
export async function askForZones(
  ctx: MutationCtx,
  userId: Id<'profiles'>,
  at: number,
): Promise<Id<'_scheduled_functions'>> {
  await clearFailure(ctx, 'driveTimeZones', userId);
  await ctx.scheduler.runAt(at + ISOCHRONES.checkAfterMs, internal.isochrones.checkZones, {
    userId,
    since: at,
  });
  return ctx.scheduler.runAt(at, internal.isochrones.recompute, { userId });
}

/**
 * **Whether a recompute due at `since` ever finished.** One that did stored both zones, or left a
 * failure on record. Zones that aren't there with no failure since then mean it was lost, which is a
 * failure like any other. A failure from before says nothing of this one: a base that ran out can leave
 * its own behind. A mutation, since those the scheduler does see through.
 */
export const checkZones = internalMutation({
  args: { userId: v.id('profiles'), since: v.number() },
  returns: v.null(),
  handler: async (ctx, { userId, since }) => {
    const now = Date.now();
    const profile = await ctx.db.get(userId);
    if (profile === null || !lacksZones(profile, now)) return null;
    const failure = await failureOf(ctx, 'driveTimeZones', userId);
    if (failure !== null && failure.lastFailedAt >= since) return null;
    await recordZonesFailure(ctx, userId, 'Lost', now, {});
    return null;
  },
});

/** Whether a person has somewhere to draw from and not both zones drawn from it. */
function lacksZones(profile: Doc<'profiles'>, now: number): boolean {
  return ['missing', 'working'].includes(driveTimeZones(profile, now));
}

/**
 * **The zones the daily retry takes**, last tried before `cutoff`: the longest waiting first, by their
 * last real try, whether parked or left with no quick retry coming (a quota spent, or one lost,
 * `lostAfterMs`). One queue and not two, so no kind of failure can keep another waiting. *Run now*
 * counts these too, so it never says there's nothing to retry while a run would find some.
 */
export const dueForDailyRetry = (ctx: QueryCtx, cutoff: number) =>
  ctx.db
    .query('jobFailures')
    .withIndex('by_job_last_failed', (q) =>
      q.eq('job', 'driveTimeZones').lt('lastFailedAt', cutoff),
    )
    // Only the newest are ever passed over: those with a quick retry still coming.
    .filter((q) =>
      q.or(
        q.neq(q.field('parkedAt'), undefined),
        q.lt(q.field('lastFailedAt'), cutoff - ISOCHRONES.lostAfterMs),
      ),
    );

/**
 * **The daily retry of zones that couldn't be worked out** (`recurringJobs.retryParkedDaily`), those
 * {@link dueForDailyRetry}. It asks a service, which a mutation can't, so each one's recompute is scheduled,
 * `dailyRetryGapMs` apart; that takes the row away, or puts it at the back. Nothing is written here:
 * one the day has no room for has to keep its place. Returns how many it asked for.
 */
export async function askAgainDaily(ctx: MutationCtx, cutoff: number): Promise<number> {
  const rows = await dueForDailyRetry(ctx, cutoff).take(ISOCHRONES.dailyRetries);
  for (const [i, row] of rows.entries()) {
    await ctx.scheduler.runAfter(i * ISOCHRONES.dailyRetryGapMs, internal.isochrones.recompute, {
      userId: row.key as Id<'profiles'>,
      retryOf: { id: row._id, failedAt: row.lastFailedAt },
      byDailyRetry: true,
    });
  }
  return rows.length;
}

// ── Everyone who has an origin and no zones, by hand ────────────────────────────────────────────

/**
 * Profiles one page reads at most: at `recoveryGapMs` and a full timeout each, under the ten minutes an
 * action may run.
 */
const PAGE_ROWS = 25;
/** What one page reads at most, by real weight: a profile can hold two polygons. */
const PAGE_BYTES = 2 * DOC_MAX;

const cursorArg = v.optional(v.union(v.string(), v.null()));

/**
 * One page of profiles: those with an origin and without both zones drawn from it, by id. No
 * coordinate leaves the query. Covers the ones that failed before failures were recorded.
 */
export const missingPage = internalQuery({
  args: { cursor: cursorArg, pageSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, pageSize }) => {
    const now = Date.now();
    const page = await ctx.db.query('profiles').paginate({
      cursor: cursor ?? null,
      numItems: Math.min(Math.max(Math.floor(pageSize ?? PAGE_ROWS), 1), PAGE_ROWS),
      maximumBytesRead: PAGE_BYTES,
    });
    const missing = page.page.filter((p) => lacksZones(p, now));
    return {
      scanned: page.page.length,
      missing: missing.map((p) => p._id),
      continueCursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});
type MissingPage = {
  scanned: number;
  missing: Id<'profiles'>[];
  continueCursor: string;
  isDone: boolean;
};

const totalsValidator = v.object({
  scanned: v.number(),
  asked: v.number(),
  ready: v.number(),
  failed: v.number(),
  /** Failures since the last success, for `recoveryStopsAfter`. */
  failedInARow: v.number(),
  /** Not asked for, since the run had stopped, and left to the daily retry. */
  left: v.number(),
});
type Totals = Infer<typeof totalsValidator>;

/** Why {@link recomputeMissing} stopped asking before the end. */
const stopReason = v.union(v.literal('dayLine'), v.literal('quotaSpent'), v.literal('failing'));
type StopReason = Infer<typeof stopReason>;

/**
 * Put someone a stopped run didn't get to on record, so the daily retry comes to them: those whose
 * zones failed before failures were recorded have nothing else that would. One already on record keeps
 * its place. Read again here, since the page they were found on may be minutes old: false, and nothing
 * written, when their zones have come since. One person a call, as a profile can weigh a megabyte.
 */
export const leaveToDailyRetry = internalMutation({
  args: { userId: v.id('profiles') },
  returns: v.boolean(),
  handler: async (ctx, { userId }) => {
    const now = Date.now();
    const profile = await ctx.db.get(userId);
    if (profile === null || !lacksZones(profile, now)) return false;
    await recordZonesFailure(ctx, userId, HELD.dayLine, now, {});
    return true;
  },
});

/**
 * **Work out the zones of everyone who has a home (or a travel base in force) and lacks them** — run
 * by hand after an outage at ORS, or after a change that broke the asking (the runbook's commands;
 * {@link countMissing} before and after). A page of profiles an execution, one person at a time
 * `recoveryGapMs` apart, then the next page with its cursor and the running totals; the last logs
 * one line, numbers only.
 *
 * It stops, saying why, when what a day leaves it is spent (`dayLine`: core's `isochroneRefusal`, whose
 * line the retries it leaves behind share), at a 403 (`quotaSpent`) and at `recoveryStopsAfter`
 * failures in a row (`failing`), rather than spend a quota on a service saying no. It then reads on to
 * the end without asking, and leaves everyone it didn't get to for the daily retry
 * ({@link leaveToDailyRetry}): the first few could be homes no road reaches, and would stop every run
 * at the same place. Running it again starts from the top and asks only for those still missing. One
 * that fails is recorded and retried like any recompute's failure. Never two runs at once: they'd ask
 * for the same people at twice the pace.
 */
export const recomputeMissing = internalAction({
  args: {
    cursor: cursorArg,
    pageSize: v.optional(v.number()),
    totals: v.optional(totalsValidator),
    /** Set once the run has stopped asking: the pages left are only put on record. */
    stopped: v.optional(stopReason),
  },
  handler: async (
    ctx,
    { cursor, pageSize, totals, stopped: before },
  ): Promise<Totals & { isDone: boolean; stopped?: StopReason }> => {
    const run: Totals = {
      ...(totals ?? { scanned: 0, asked: 0, ready: 0, failed: 0, failedInARow: 0, left: 0 }),
    };
    const sized = pageSize !== undefined ? { pageSize } : {};
    const page: MissingPage = await ctx.runQuery(internal.isochrones.missingPage, {
      cursor: cursor ?? null,
      ...sized,
    });
    run.scanned += page.scanned;
    let stopped: StopReason | undefined = before;
    let reached = 0;
    for (const userId of page.missing) {
      if (stopped !== undefined) break;
      if (run.asked > 0) {
        await new Promise((resolve) => setTimeout(resolve, ISOCHRONES.recoveryGapMs));
      }
      const { outcome, failure } = await recomputeOne(ctx, userId, 'retry', {
        onlyIfMissing: true,
      });
      if (isHeld(failure)) {
        stopped = failure === HELD.quotaSpent ? 'quotaSpent' : 'dayLine';
        break;
      }
      reached++;
      if (outcome === 'notNeeded') continue;
      run.asked++;
      if (outcome === 'ready') run.ready++;
      if (failure === undefined) {
        run.failedInARow = 0;
        continue;
      }
      run.failed++;
      run.failedInARow++;
      if (failure === QUOTA_REFUSED) stopped = 'quotaSpent';
      else if (run.failedInARow >= ISOCHRONES.recoveryStopsAfter) stopped = 'failing';
    }
    for (const userId of page.missing.slice(reached)) {
      const left: boolean = await ctx.runMutation(internal.isochrones.leaveToDailyRetry, {
        userId,
      });
      if (left) run.left++;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.isochrones.recomputeMissing, {
        cursor: page.continueCursor,
        ...sized,
        totals: run,
        ...(stopped !== undefined ? { stopped } : {}),
      });
    } else {
      // Numbers only: never a place or an id.
      console.log(
        `isochrones.recomputeMissing: ${stopped === undefined ? 'done' : `stopped (${stopped})`} — ${run.scanned} profiles read, ${run.asked} asked for, ${run.ready} worked out, ${run.failed} failed, ${run.left} left to the daily retry`,
      );
    }
    return {
      ...run,
      isDone: page.isDone,
      ...(stopped !== undefined ? { stopped } : {}),
    };
  },
});

/** **How many still lack their zones**, before and after {@link recomputeMissing}. Asks no one. */
export const countMissing = internalAction({
  args: { pageSize: v.optional(v.number()) },
  handler: async (ctx, { pageSize }): Promise<{ scanned: number; missing: number }> => {
    const sum = { scanned: 0, missing: 0 };
    let cursor: string | null = null;
    for (;;) {
      const page: MissingPage = await ctx.runQuery(internal.isochrones.missingPage, {
        cursor,
        ...(pageSize !== undefined ? { pageSize } : {}),
      });
      sum.scanned += page.scanned;
      sum.missing += page.missing.length;
      if (page.isDone) return sum;
      cursor = page.continueCursor;
    }
  },
});
