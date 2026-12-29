/**
 * **The per-person limiter and the shared ceilings, server side** (B07-2). The numbers and the window
 * math are core's (`rateLimits`); this is where they meet the tables.
 *
 * ## A person's limit
 *
 * {@link takeLimit} decides and counts in the caller's own transaction: one read and (when it lets the
 * act in) one write of the person's `personLimits` row for that action. Convex serializes two
 * concurrent takes on one row, so a double tap can't both slip under the line; a refusal throws, so
 * the act's own writes roll back with it and nothing the person wrote is lost (the client keeps it
 * and shows the refusal as a toast). An action can't hold a transaction, so it asks
 * `limits.take` (a mutation) just before it calls out ({@link takeLimitInAction}).
 *
 * Staff — moderators and admins — are exempt ({@link limitExempt}); the ceilings bind them too.
 *
 * ## A ceiling
 *
 * The count is the meter's own row (`externalApiCalls`, one per provider and UTC day), which every
 * caller already adds to, crons included. Reading it adds no counter and no write: a mutation that
 * checks reads one document; an action checks through a query, which never conflicts with the
 * meter's writes. A check is not a reservation, so calls already in flight when the day's count
 * reaches the line still go out: a ceiling can be passed by as many calls as are running at once.
 * Drive-time zones are the exception: `isochrones.beginRecompute` allows and counts each request in
 * one transaction, so theirs can't be.
 * Staff hear about it from the meter (`lib/apiMeter`), once a day, when the count crosses.
 *
 * **Never a ceiling on safety work.** Only person-asked calls with a plain refusal call these; the
 * hazard weather refresh and the weather alerts never do.
 */

import {
  CEILING_UNIT,
  type CeilingProvider,
  ceilingReached,
  ceilingRefusal,
  countTake,
  decideTake,
  ISOCHRONE_METERS,
  ISOCHRONES,
  type IsochronesSpent,
  keptForDailyRetry,
  LIMITS,
  type LimitAction,
  type LimitRefusal,
  limitRefusal,
  nextUtcDayMs,
  roleMeets,
} from '@skating/core';
import type { StaffContent } from '@skating/email';
import { ConvexError } from 'convex/values';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { ActionCtx, MutationCtx, QueryCtx } from '../_generated/server';

/**
 * What `limits.take` throws for a signed-in caller with no profile yet: nobody to count the act
 * against. A caller with something already held to show (the weather panel's `passesOrHeld`) reads
 * it as a refusal like a limit's.
 */
export const NO_PROFILE_TO_COUNT = 'Not authenticated';

/** Moderators and admins: never held to a person's limit. */
export function limitExempt(profile: Pick<Doc<'profiles'>, 'role'>): boolean {
  return roleMeets(profile.role, 'moderator');
}

async function limitRow(ctx: QueryCtx, profileId: Id<'profiles'>, action: LimitAction) {
  return await ctx.db
    .query('personLimits')
    .withIndex('by_profile_action', (q) => q.eq('profileId', profileId).eq('action', action))
    .unique();
}

/**
 * Decide and count `cost` of `action` for `profile`, in the caller's transaction: `null` when it
 * fits (and is counted), else the refusal (nothing written). Staff always fit, and are not counted.
 */
export async function tryTakeLimit(
  ctx: MutationCtx,
  profile: Pick<Doc<'profiles'>, '_id' | 'role'>,
  action: LimitAction,
  cost = 1,
  now: number = Date.now(),
): Promise<LimitRefusal | null> {
  if (limitExempt(profile) || cost === 0) return null;
  const row = await limitRow(ctx, profile._id, action);
  const decision = decideTake(row?.stamps ?? [], now, cost, LIMITS[action]);
  if (!decision.ok) return limitRefusal(action, decision.retryAt, now);
  const fields = { stamps: decision.stamps, expiresAt: decision.expiresAt };
  if (row) await ctx.db.patch(row._id, fields);
  else await ctx.db.insert('personLimits', { profileId: profile._id, action, ...fields });
  return null;
}

/**
 * Count `cost` of `action` for `profile` and never refuse (B07-2, D3): for an act nothing may hold
 * back — a report that files a hazard — which still counts toward the day's line for the acts after
 * it. Staff are not counted, as in {@link tryTakeLimit}.
 */
export async function countLimit(
  ctx: MutationCtx,
  profile: Pick<Doc<'profiles'>, '_id' | 'role'>,
  action: LimitAction,
  cost = 1,
  now: number = Date.now(),
): Promise<void> {
  if (limitExempt(profile) || cost === 0) return;
  const row = await limitRow(ctx, profile._id, action);
  const { stamps, expiresAt } = countTake(row?.stamps ?? [], now, cost, LIMITS[action]);
  if (row) await ctx.db.patch(row._id, { stamps, expiresAt });
  else await ctx.db.insert('personLimits', { profileId: profile._id, action, stamps, expiresAt });
}

/**
 * Give back the newest of `profileId`'s counts for `action`: for an act that failed on our side after
 * it was counted, so the person can ask again at once. A staff member, never counted, has no row.
 */
export async function refundLimit(
  ctx: MutationCtx,
  profileId: Id<'profiles'>,
  action: LimitAction,
): Promise<void> {
  const row = await limitRow(ctx, profileId, action);
  if (!row || row.stamps.length === 0) return;
  // Sorted on every write (core's `decideTake`), so the newest is last.
  await ctx.db.patch(row._id, { stamps: row.stamps.slice(0, -1) });
}

/**
 * **What an ordinary upload address was granted for** (B07-2). A hazard's photos count under their
 * own limit, so photos posted elsewhere never stand in front of a hazard — and the server never learns
 * which address a file was sent to, so nothing ties a file to the limit it came under. What it can
 * hold is a count: each ordinary address minted leaves a grant here (one stamp, kept a month), and
 * an ordinary photo row spends two — its full image and thumbnail
 * (`photos.create`). A photo made from addresses granted for a hazard holds no grant, so it is made
 * as a hazard's (`photos.purpose`) and goes only on a hazard. Not a `LIMITS` key: nothing is refused
 * by it but an ordinary photo whose uploads were not ordinary. Staff, never limited, hold none.
 */
export const UPLOAD_GRANTS = 'photoUploadGrants';
/**
 * How long an unused grant is kept. Time isn't what makes it sound — a grant comes only from an
 * ordinary address, so however old, it stands for one — the cap below bounds the row, and this only
 * lets the prune take a row nobody uses. So it outlasts any wait an honest upload can have: a phone
 * that sent both files and lost signal before the row was made reuses them when it's back, days
 * later, without minting again, and a Post's reports are refused past a week anyway.
 */
export const UPLOAD_GRANT_LIFE_MS = 30 * 24 * 60 * 60 * 1000;
/** The most unused grants a person holds, the oldest let go first: two hours' worth of addresses. */
export const MAX_UPLOAD_GRANTS = LIMITS.photoUpload.max * 2;

async function grantsRow(ctx: QueryCtx, profileId: Id<'profiles'>) {
  return await ctx.db
    .query('personLimits')
    .withIndex('by_profile_action', (q) => q.eq('profileId', profileId).eq('action', UPLOAD_GRANTS))
    .unique();
}

/** Record one ordinary upload address minted for `profile` (see {@link UPLOAD_GRANTS}). */
export async function grantUpload(
  ctx: MutationCtx,
  profile: Pick<Doc<'profiles'>, '_id' | 'role'>,
  now: number = Date.now(),
): Promise<void> {
  if (limitExempt(profile)) return;
  const row = await grantsRow(ctx, profile._id);
  const live = (row?.stamps ?? []).filter((t) => t > now - UPLOAD_GRANT_LIFE_MS);
  const stamps = [...live, now].slice(-MAX_UPLOAD_GRANTS);
  const expiresAt = now + UPLOAD_GRANT_LIFE_MS;
  if (row) await ctx.db.patch(row._id, { stamps, expiresAt });
  else
    await ctx.db.insert('personLimits', {
      profileId: profile._id,
      action: UPLOAD_GRANTS,
      stamps,
      expiresAt,
    });
}

/**
 * Spend `count` of `profile`'s unused ordinary upload grants, oldest first: `false` (nothing spent)
 * when they hold fewer. Staff always have them.
 */
export async function spendUploadGrants(
  ctx: MutationCtx,
  profile: Pick<Doc<'profiles'>, '_id' | 'role'>,
  count: number,
  now: number = Date.now(),
): Promise<boolean> {
  if (limitExempt(profile)) return true;
  const row = await grantsRow(ctx, profile._id);
  const live = (row?.stamps ?? []).filter((t) => t > now - UPLOAD_GRANT_LIFE_MS);
  if (row === null || live.length < count) return false;
  await ctx.db.patch(row._id, { stamps: live.slice(count) });
  return true;
}

/** {@link tryTakeLimit}, throwing its refusal (a coded `ConvexError` every client toasts). */
export async function takeLimit(
  ctx: MutationCtx,
  profile: Pick<Doc<'profiles'>, '_id' | 'role'>,
  action: LimitAction,
  cost = 1,
): Promise<void> {
  const refusal = await tryTakeLimit(ctx, profile, action, cost);
  if (refusal !== null) throw new ConvexError(refusal);
}

/**
 * The action-side take: the caller's own limit, counted by `limits.take` just before the outside
 * call. Throws the refusal; a caller with an answer of its own for "not now" catches it.
 */
export async function takeLimitInAction(
  ctx: Pick<ActionCtx, 'runMutation'>,
  action: LimitAction,
  cost = 1,
): Promise<void> {
  const refusal = await ctx.runMutation(internal.limits.take, { action, cost });
  if (refusal !== null) throw new ConvexError(refusal);
}

/** Today's row of the meter for `provider` (a UTC day), if anything was counted. */
function meterRow(ctx: QueryCtx, provider: string, now: number) {
  // The meter's UTC day (`lib/apiMeter`'s `apiCallDayMs`; not imported, so the meter can import this).
  const dayMs = nextUtcDayMs(now) - 86_400_000;
  return ctx.db
    .query('externalApiCalls')
    .withIndex('by_provider_day', (q) => q.eq('provider', provider).eq('dayMs', dayMs))
    .first();
}

/**
 * What has been asked of the day's isochrones, and by whom (core's `ISOCHRONES`). The counts are
 * today's; the service's last refusal is the newest of any day, since the hold it starts can run past
 * our midnight.
 */
export async function isochronesSpent(ctx: QueryCtx, now: number): Promise<IsochronesSpent> {
  const refused = await ctx.db
    .query('externalApiCalls')
    .withIndex('by_provider_day', (q) => q.eq('provider', ISOCHRONE_METERS.refused))
    .order('desc')
    .first();
  return {
    asked: (await meterRow(ctx, ISOCHRONE_METERS.asked, now))?.calls ?? 0,
    byDailyRetry: (await meterRow(ctx, ISOCHRONE_METERS.byDailyRetry, now))?.calls ?? 0,
    refused: refused !== null && now - refused.updatedAt < ISOCHRONES.refusedForMs,
  };
}

/**
 * The day's count toward `provider`'s ceiling, from the meter's row. OpenRouteService's has what is
 * still kept for the daily retry counted as spent: it is, to anyone this ceiling refuses.
 */
export async function ceilingCount(
  ctx: QueryCtx,
  provider: CeilingProvider,
  now: number = Date.now(),
): Promise<number> {
  if (provider === 'ors') {
    const { asked, byDailyRetry } = await isochronesSpent(ctx, now);
    return asked + keptForDailyRetry(byDailyRetry);
  }
  return (await meterRow(ctx, provider, now))?.[CEILING_UNIT[provider]] ?? 0;
}

/** The refusal when `provider`'s ceiling is reached today, else `null`. */
export async function ceilingRefusalNow(
  ctx: QueryCtx,
  provider: CeilingProvider,
  now: number = Date.now(),
): Promise<LimitRefusal | null> {
  return ceilingReached(provider, await ceilingCount(ctx, provider, now))
    ? ceilingRefusal(provider, now)
    : null;
}

/** In a mutation: throw the ceiling's refusal when it is reached today. */
export async function assertUnderCeiling(ctx: QueryCtx, provider: CeilingProvider): Promise<void> {
  const refusal = await ceilingRefusalNow(ctx, provider);
  if (refusal !== null) throw new ConvexError(refusal);
}

/** In an action: the ceiling's refusal when reached today (read through a query), else `null`. */
export async function ceilingRefusalInAction(
  ctx: Pick<ActionCtx, 'runQuery'>,
  provider: CeilingProvider,
): Promise<LimitRefusal | null> {
  return await ctx.runQuery(internal.limits.ceiling, { provider });
}

/** In an action: throw the ceiling's refusal when it is reached today. */
export async function assertUnderCeilingInAction(
  ctx: Pick<ActionCtx, 'runQuery'>,
  provider: CeilingProvider,
): Promise<void> {
  const refusal = await ceilingRefusalInAction(ctx, provider);
  if (refusal !== null) throw new ConvexError(refusal);
}

const CEILING_NAMES: Readonly<Record<CeilingProvider, string>> = {
  ors: 'OpenRouteService',
  geoapify: 'Geoapify',
  'open-meteo': 'Open-Meteo',
};

const CEILING_PAUSES: Readonly<Record<CeilingProvider, string>> = {
  ors: `Skaters can’t set a new home or travel base until then. Up to ${ISOCHRONES.keptForDailyRetry} of them are kept for drive-time zones that couldn’t be worked out before.`,
  geoapify: 'Address search answers “try later” until then; “Use my current location” still works.',
  'open-meteo':
    'Weather a skater opens that isn’t already stored waits until then, and new reports skip their filled-in conditions. The hazard weather refresh, the weather alerts and the archive keep running.',
};

/**
 * The staff email when a ceiling is reached (once a UTC day per service, sent by the meter as the
 * count crosses). Counts and times only: no person, no place.
 */
export function ceilingAlert(provider: CeilingProvider, ceiling: number): StaffContent {
  const name = CEILING_NAMES[provider];
  return {
    subject: `${name} reached today’s ceiling`,
    channel: 'ALERT · QUOTA',
    meta: ['ONCE A DAY'],
    title: `${name} reached today’s ceiling`,
    blocks: [
      {
        kind: 'lede',
        text: `Today’s calls to ${name} reached ${ceiling.toLocaleString('en-US')}, the ceiling set for a day. ${CEILING_PAUSES[provider]}`,
      },
      {
        kind: 'facts',
        rows: [
          { label: 'Back', value: 'At midnight UTC' },
          { label: 'More today', value: 'This is the only email about it today' },
        ],
      },
    ],
    button: { label: 'Open the Cost Ledger', path: '/admin/machinery/ledger' },
  };
}
