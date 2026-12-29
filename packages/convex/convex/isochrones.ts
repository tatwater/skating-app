/**
 * Drive-time isochrone computation (Phase 04, decision #2). Turns a user's PRIVATE `homeCoord` (D11)
 * into the cached band geometry every drive-time read consumes: the 30/60-min **ORS isochrone
 * polygons** and the 90-min **crow-flies `outerRadiusMeters`** fallback (hosted ORS caps isochrones at
 * 60 min). `homeCoord` never leaves the server — only the derived polygons + radius are stored.
 *
 * Recompute is an **action** because it makes an outbound HTTP call to OpenRouteService (needs the
 * `ORS_API_KEY` env var); it reads the home via an internal query and writes bands via an internal
 * mutation, since actions have no direct db access. Scheduled from `profiles.setHome` on home change
 * (D18) — rate-limited by only ever running on an actual change, not per read. The outer radius is
 * computed locally (no API), so the 90 band still works even if ORS is unreachable.
 *
 * **A recompute that fails says so, and is tried again** (D514). It used to log a line, save the
 * person without polygons, and never come back; every nearby alert with a 30 or 60 minute reach
 * then matched nothing. Now {@link storeBands}, in one transaction:
 *
 * - keeps the polygons already drawn from the same origin, and drops any drawn from another;
 * - records the failure in `jobFailures` (`driveTimeZones`, keyed by profile id; a class, never a
 *   place), so Health counts it under *retry parked recurring work*;
 * - schedules the next try ({@link RETRY_WAITS_MS}) until the third failure in a row parks it
 *   (`lib/attempts`); from then on the daily retry asks ({@link retryDriveTimeZones}). A spent
 *   quota goes straight to the daily retry: nothing sooner can get through.
 *
 * A recompute that never got as far as {@link storeBands} (an action runs once at most, and a deploy
 * can kill it) is caught by {@link checkZones}, scheduled beside each one ({@link askForZones}).
 *
 * Settings reads where a person's zones stand off their own profile (core's `driveTimeZones`).
 * {@link recomputeMissing} is the by-hand run for everyone who has an origin and no zones.
 */

import {
  type DriveTimeBands,
  driveOrigin,
  driveTimeZones,
  ORS_BAND_RANGES_SEC,
  ORS_ISOCHRONE_URL,
  type OrsIsochroneResponse,
  outerBandRadiusMeters,
  parseOrsIsochrones,
  viewerDriveTime,
} from '@skating/core';
import { type Infer, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from './_generated/server';
import { meterOrs, ORS_PROVIDER, recordApiCall } from './lib/apiMeter';
import { ceilingCount } from './lib/limits';
import { DOC_MAX, errorClassOf } from './lib/readBudget';
import { clearFailure, failureOf, recordFailure, runItem } from './lib/recurringWork';
import { geoJson, latLng } from './lib/validators';

/** The 90-min band has no ORS polygon (60-min cap), so it's a uniform crow-flies radius (decision #2). */
const OUTER_BAND_MINUTES = 90;

/** How long one ORS request may take. Without it a hung one runs to the action's limit, unrecorded. */
const ORS_TIMEOUT_MS = 15_000;

/**
 * How long after the first and the second failure in a row the next try comes. The third parks it
 * (`lib/attempts`' `MAX_ATTEMPTS`), and the daily retry takes over. The first outlasts ORS's
 * per-minute quota (a 429); the second, a short outage.
 */
export const RETRY_WAITS_MS: readonly [number, number] = [5 * 60_000, 60 * 60_000];

/**
 * A failure still waiting on its next try this long after it last failed has lost it (its action was
 * killed, by a deploy say): well past the longest wait, so the daily retry takes it.
 */
export const LOST_RETRY_MS = 6 * 60 * 60_000;

/** How long after a recompute was due {@link checkZones} looks: well past the longest one takes. */
export const CHECK_AFTER_MS = 10 * 60_000;

/** Failures no try later today gets past: HeiGIT's quota spent, or our own line ({@link DAY_LINE}). */
const SPENT_FOR_THE_DAY: ReadonlySet<string> = new Set(['Http403', 'DayLine']);

/**
 * One outage can park many people at once. The daily retry takes this many a turn, and has five turns
 * a run (`recurringJobs`' `DAILY_RETRIES`), so 200 a day of the 500 HeiGIT publishes; and it spreads
 * them over {@link DAILY_SPREAD_MS} at random, since asked for together most would only be told 429.
 */
export const DAILY_BATCH = 40;
export const DAILY_SPREAD_MS = 30 * 60_000;

/** The answer to "what is there to draw?": see {@link getOriginForIsochrones}. */
type OriginAnswer = { origin: { lat: number; lng: number } | null; stands: boolean };

/**
 * The origin a profile's bands should be drawn from right now — **the travel base while it's in
 * force, else home** (`driveOrigin`, B03 §11) — or `null` when there is neither. Internal: the
 * coordinate never reaches a client. `stands` is whether the failure a retry is for (`retryOf`) is
 * still the one on record: once another recompute has cleared or replaced it, there is nothing to
 * ask again.
 */
export const getOriginForIsochrones = internalQuery({
  args: { userId: v.id('profiles'), retryOf: v.optional(v.id('jobFailures')) },
  handler: async (ctx, { userId, retryOf }): Promise<OriginAnswer> => {
    const profile = await ctx.db.get(userId);
    return {
      origin: (profile && driveOrigin(profile, Date.now())) ?? null,
      stands: retryOf === undefined || (await ctx.db.get(retryOf)) !== null,
    };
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
 * One failed try, recorded by the rule, and its next scheduled while it isn't parked. A recompute
 * that is no retry (a new home, a base set or over, the by-hand run) starts the count again: what
 * failed before was for another place, or another day. Its new row also ends the old one's retries,
 * which look for theirs. A quota spent for the day waits for the daily retry instead.
 */
async function recordZonesFailure(
  ctx: MutationCtx,
  userId: Id<'profiles'>,
  errorClass: string,
  now: number,
  { retryOf, byDailyRetry }: { retryOf?: Id<'jobFailures'>; byDailyRetry?: boolean },
): Promise<void> {
  if (retryOf === undefined) await clearFailure(ctx, 'driveTimeZones', userId);
  await recordFailure(ctx, 'driveTimeZones', userId, errorClass, now, {
    ...(byDailyRetry === true ? { byDailyRetry: true } : {}),
  });
  const row = (await failureOf(ctx, 'driveTimeZones', userId)) as Doc<'jobFailures'>;
  if (row.parkedAt !== undefined || SPENT_FOR_THE_DAY.has(errorClass)) return;
  // Spread by a fifth, so those an outage failed together don't come back together.
  const wait = (RETRY_WAITS_MS[row.attempts - 1] ?? RETRY_WAITS_MS[1]) * (1 + Math.random() / 5);
  await ctx.scheduler.runAfter(wait, internal.isochrones.recompute, { userId, retryOf: row._id });
}

/**
 * **One ORS request, metered** (B01-8e, the founder's ruling 7; D219 amended): today's
 * `externalApiCalls` row for {@link ORS_PROVIDER}, one call of weight 1 — `lib/apiMeter`'s
 * `meterOrs` calls it from the action, once per request sent. Internal: the meter is a count, never a
 * coordinate or a person.
 */
export const recordOrsCallMutation = internalMutation({
  args: { nowMs: v.number() },
  returns: v.null(),
  handler: async (ctx, { nowMs }) => {
    await recordApiCall(ctx, ORS_PROVIDER, 1, nowMs);
    return null;
  },
});

/** What ORS answered: the bands that came, and, unless both did, the class of what went wrong. */
type OrsAnswer = { band30?: unknown; band60?: unknown; failure?: string };

/**
 * Call ORS for the 30/60-min isochrones around `origin`. The request is metered just before it is
 * sent (`meterOrs`), so one that then fails still counts — what the quota counts is what was asked —
 * and a request never sent (no key) is never metered. Every way of not getting both bands is a
 * `failure`: `NoKey`, `Http<status>` (a 403 is the day's quota spent), `TimedOut`, the error's class
 * for one that threw, `BandsMissing` for a 200 without both polygons.
 */
async function fetchOrsBands(
  ctx: ActionCtx,
  origin: { lat: number; lng: number },
): Promise<OrsAnswer> {
  const apiKey = process.env.ORS_API_KEY;
  if (!apiKey) {
    console.warn('ORS_API_KEY not set — skipping isochrone polygons (90-min radius still applies)');
    return { failure: 'NoKey' };
  }
  try {
    await meterOrs(ctx);
    const res = await fetch(ORS_ISOCHRONE_URL, {
      method: 'POST',
      headers: { Authorization: apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        locations: [[origin.lng, origin.lat]],
        range: [ORS_BAND_RANGES_SEC.band30, ORS_BAND_RANGES_SEC.band60],
        range_type: 'time',
      }),
      signal: AbortSignal.timeout(ORS_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`ORS isochrone request failed: ${res.status}`);
      return { failure: `Http${res.status}` };
    }
    const bands = parseOrsIsochrones((await res.json()) as OrsIsochroneResponse);
    return bands.band30 !== undefined && bands.band60 !== undefined
      ? bands
      : { ...bands, failure: 'BandsMissing' };
  } catch (err) {
    console.warn('ORS isochrone request threw', err);
    const timedOut = (err as { name?: unknown } | null)?.name === 'TimeoutError';
    return { failure: timedOut ? 'TimedOut' : errorClassOf(err) };
  }
}

/** One recompute's outcome: {@link storeBands}', with the class of a failure. */
type Recomputed = { outcome: Stored; failure?: string };

/** {@link recompute}'s body, which {@link recomputeMissing} runs for one person after another. */
async function recomputeOne(
  ctx: ActionCtx,
  userId: Id<'profiles'>,
  retry: { retryOf?: Id<'jobFailures'>; byDailyRetry?: boolean } = {},
): Promise<Recomputed> {
  const { origin, stands }: OriginAnswer = await ctx.runQuery(
    internal.isochrones.getOriginForIsochrones,
    { userId, ...(retry.retryOf !== undefined ? { retryOf: retry.retryOf } : {}) },
  );
  if (!stands) return { outcome: 'moved' };
  const computedAt = Date.now();
  if (!origin) {
    const outcome: Stored = await ctx.runMutation(internal.isochrones.storeBands, {
      userId,
      computedAt,
    });
    return { outcome };
  }
  // A person's own change was held to the day's ceiling when they made it (`takeBaseChange`). A retry
  // stops well short of that, at the by-hand run's line: the rest of the day is for people changing
  // where they skate from.
  const paused =
    retry.retryOf !== undefined &&
    ((await ctx.runQuery(internal.isochrones.atDayLine, {})) as boolean);
  const { failure, ...bands } = paused
    ? ({ failure: 'DayLine' } as OrsAnswer)
    : await fetchOrsBands(ctx, origin);
  const place = {
    userId,
    origin,
    outerRadiusMeters: outerBandRadiusMeters(OUTER_BAND_MINUTES),
    computedAt,
    ...retry,
  };
  const stored = await runItem<Stored>(ctx, internal.isochrones.storeBands, {
    ...place,
    ...bands,
    ...(failure !== undefined ? { failure } : {}),
  });
  if (stored.ok) return { outcome: stored.value, ...(failure !== undefined ? { failure } : {}) };
  // Polygons Convex won't hold (too big a ring): a failure like any other, recorded without them.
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
 * Scheduled ({@link askForZones}) by `setHome`, `setTravelBase`/`clearTravelBase`, and once at a base's `until`, so the
 * bands come home on their own; and, with `retryOf`, by a failure and the daily retry.
 */
export const recompute = internalAction({
  args: {
    userId: v.id('profiles'),
    retryOf: v.optional(v.id('jobFailures')),
    byDailyRetry: v.optional(v.boolean()),
  },
  handler: async (ctx, { userId, ...retry }): Promise<void> => {
    await recomputeOne(ctx, userId, retry);
  },
});

/**
 * **Ask for a person's zones** at `at`: what every change to where they're drawn from schedules. The
 * recompute, and {@link checkZones} after it. Returns the recompute's id, for a caller that may cancel
 * it.
 */
export async function askForZones(
  ctx: MutationCtx,
  userId: Id<'profiles'>,
  at: number,
): Promise<Id<'_scheduled_functions'>> {
  await ctx.scheduler.runAt(at + CHECK_AFTER_MS, internal.isochrones.checkZones, {
    userId,
    since: at,
  });
  return ctx.scheduler.runAt(at, internal.isochrones.recompute, { userId });
}

/**
 * **Whether a recompute due at `since` ever finished.** One that did left the origin it was drawn from,
 * or a failure on record. Zones still `working` with no failure since then mean it was lost, which is a
 * failure like any other; one from before is another place's, and says nothing of this. A mutation,
 * since those the scheduler does see through.
 */
export const checkZones = internalMutation({
  args: { userId: v.id('profiles'), since: v.number() },
  returns: v.null(),
  handler: async (ctx, { userId, since }) => {
    const now = Date.now();
    const profile = await ctx.db.get(userId);
    if (profile === null || driveTimeZones(profile, now) !== 'working') return null;
    const failure = await failureOf(ctx, 'driveTimeZones', userId);
    if (failure !== null && failure.lastFailedAt >= since) return null;
    await recordZonesFailure(ctx, userId, 'Lost', now, {});
    return null;
  },
});

/**
 * **The daily retry of zones that couldn't be worked out** (`recurringJobs.retryParkedDaily`),
 * {@link DAILY_BATCH} a turn: first those with no try of their own coming (a spent quota, or a try that
 * was lost: {@link LOST_RETRY_MS}), then the least recently tried parked ones. That way round, homes no
 * road reaches can't keep the others waiting: every one taken joins the back of the parked. It asks a
 * service, which a mutation can't, so each is stamped as tried now (which puts it there, and out of
 * this run) and its recompute scheduled; that clears the row, or records one more failure on it.
 */
export async function retryDriveTimeZones(
  ctx: MutationCtx,
  cutoff: number,
  now: number,
): Promise<'asked' | 'none'> {
  const stopped = await ctx.db
    .query('jobFailures')
    .withIndex('by_job_parked', (q) => q.eq('job', 'driveTimeZones').eq('parkedAt', undefined))
    .filter((q) => q.lt(q.field('lastFailedAt'), cutoff - LOST_RETRY_MS))
    .take(DAILY_BATCH);
  const rows =
    stopped.length > 0
      ? stopped
      : await ctx.db
          .query('jobFailures')
          .withIndex('by_job_parked', (q) =>
            q.eq('job', 'driveTimeZones').gt('parkedAt', 0).lt('parkedAt', cutoff),
          )
          .take(DAILY_BATCH);
  for (const row of rows) {
    await ctx.db.patch(row._id, { parkedAt: now, retriedAt: now });
    await ctx.scheduler.runAfter(Math.random() * DAILY_SPREAD_MS, internal.isochrones.recompute, {
      userId: row.key as Id<'profiles'>,
      retryOf: row._id,
      byDailyRetry: true,
    });
  }
  return rows.length > 0 ? 'asked' : 'none';
}

// ── Everyone who has an origin and no zones, by hand ────────────────────────────────────────────

/** Profiles one page reads at most: at {@link ASK_GAP_MS} and a full timeout each, under 10 minutes. */
export const PAGE_ROWS = 25;
/** What one page reads at most, by real weight: a profile can hold two polygons. */
const PAGE_BYTES = 2 * DOC_MAX;
/**
 * The pace: fifteen a minute, under the twenty HeiGIT publishes for isochrones (its forty is for
 * directions), so a skater setting a home meanwhile still gets through.
 */
export const ASK_GAP_MS = 4_000;
/**
 * The run, and every retry, stops once this many isochrones have been asked for today by anyone: short
 * of the 500 a day HeiGIT publishes, so neither spends what the day's skaters need.
 */
export const DAY_LINE = 400;
/**
 * Failures in a row that say it's the service and not the person: the run stops asking. Not fewer: a
 * run starts from the top, so a few homes no road reaches, one after another, would stop every one.
 */
export const STOP_AFTER_FAILURES = 10;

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
    const missing = page.page.filter((p) =>
      ['missing', 'working'].includes(driveTimeZones(p, now)),
    );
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

/** Whether today's isochrones, by the meter's count, have reached {@link DAY_LINE}. */
export const atDayLine = internalQuery({
  args: {},
  handler: async (ctx): Promise<boolean> => (await ceilingCount(ctx, 'ors')) >= DAY_LINE,
});

const totalsValidator = v.object({
  scanned: v.number(),
  asked: v.number(),
  ready: v.number(),
  failed: v.number(),
  /** Failures since the last success, for {@link STOP_AFTER_FAILURES}. */
  failedInARow: v.number(),
});
type Totals = Infer<typeof totalsValidator>;

/** Why {@link recomputeMissing} stopped before the end. */
type StopReason = 'dayLine' | 'quotaSpent' | 'failing';

/**
 * **Work out the zones of everyone who has a home (or a travel base in force) and lacks them** — run
 * by hand after an outage at ORS, or after a change that broke the asking (the runbook's commands;
 * {@link countMissing} before and after). A page of profiles an execution, one person at a time
 * {@link ASK_GAP_MS} apart, then the next page with its cursor and the running totals; the last logs
 * one line, numbers only.
 *
 * It stops, saying why, at {@link DAY_LINE}, at a 403 (the day's quota spent) and at
 * {@link STOP_AFTER_FAILURES} failures in a row, rather than spend a quota on a service saying no.
 * Nothing carries over that needs resuming: running it again starts from the top and asks only for
 * those still missing. One that fails is recorded and retried like any recompute's failure. Never two
 * runs at once: they'd ask for the same people at twice the pace.
 */
export const recomputeMissing = internalAction({
  args: {
    cursor: cursorArg,
    pageSize: v.optional(v.number()),
    totals: v.optional(totalsValidator),
  },
  handler: async (
    ctx,
    { cursor, pageSize, totals },
  ): Promise<Totals & { isDone: boolean; stopped?: StopReason }> => {
    const run: Totals = {
      ...(totals ?? { scanned: 0, asked: 0, ready: 0, failed: 0, failedInARow: 0 }),
    };
    const sized = pageSize !== undefined ? { pageSize } : {};
    const page: MissingPage = await ctx.runQuery(internal.isochrones.missingPage, {
      cursor: cursor ?? null,
      ...sized,
    });
    run.scanned += page.scanned;
    let stopped: StopReason | undefined;
    for (const userId of page.missing) {
      if ((await ctx.runQuery(internal.isochrones.atDayLine, {})) as boolean) {
        stopped = 'dayLine';
        break;
      }
      if (run.asked > 0) await new Promise((resolve) => setTimeout(resolve, ASK_GAP_MS));
      run.asked++;
      const { outcome, failure } = await recomputeOne(ctx, userId);
      if (outcome === 'ready') run.ready++;
      if (failure === undefined) {
        run.failedInARow = 0;
        continue;
      }
      run.failed++;
      run.failedInARow++;
      if (failure === 'Http403') stopped = 'quotaSpent';
      else if (run.failedInARow >= STOP_AFTER_FAILURES) stopped = 'failing';
      if (stopped !== undefined) break;
    }
    if (stopped === undefined && !page.isDone) {
      await ctx.scheduler.runAfter(0, internal.isochrones.recomputeMissing, {
        cursor: page.continueCursor,
        ...sized,
        totals: run,
      });
    } else {
      // Numbers only: never a place or an id.
      console.log(
        `isochrones.recomputeMissing: ${stopped === undefined ? 'done' : `stopped (${stopped})`} — ${run.scanned} profiles read, ${run.asked} asked for, ${run.ready} worked out, ${run.failed} failed`,
      );
    }
    return {
      ...run,
      isDone: stopped === undefined && page.isDone,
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
