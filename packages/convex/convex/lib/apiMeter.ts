/**
 * Outbound third-party API metering (A06h / **D158**).
 *
 * ## Why this exists
 *
 * D158 makes buying Open-Meteo's paid plan conditional on *"sustained free-tier use above ~7,000
 * calls/day"* — a trigger that could not fire, because **nothing in the weather path counted
 * anything**. No token bucket, no rate limiter, no metric. A06h adds a corpus-wide daily cron on top
 * of the existing drawer-open fetches, which is exactly the change that makes the ceiling reachable,
 * so the counter ships with it rather than after it.
 *
 * ## It is a meter, not a limiter — and that is a decision, not an omission
 *
 * Nothing blocks on these numbers. A limiter that silently dropped weather fetches at some threshold
 * would degrade the app to protect a budget the founder would rather simply pay, and it would do so
 * invisibly: blank strips, stale decay, a filter quietly missing lakes. Counting surfaces the
 * decision and leaves it to a human, which is the same posture as the bounty gate that had to stop
 * throwing so suppressed events would still be visible (Phase 07).
 *
 * ## Weighted vs raw
 *
 * Open-Meteo bills fractionally — roughly `ceil(days / 14) × (variables / 10)` — so one 92-day
 * backfill with 11 variables is ~7 billed calls in a single HTTP request. Recording both means the
 * trigger reads the number the provider actually counts, while the raw count stays available for
 * "are we hammering someone" questions that are about request rate rather than billing.
 */

import {
  CEILING_PROVIDERS,
  CEILING_UNIT,
  CEILINGS,
  type CeilingProvider,
  ceilingReached,
  ISOCHRONE_METERS,
} from '@skating/core';
import { internal } from '../_generated/api';
import type { ActionCtx, MutationCtx } from '../_generated/server';
import { ceilingAlert } from './limits';

const DAY_MS = 86_400_000;

/** Open-Meteo's own weighting thresholds, from their pricing page. */
const BILLED_DAYS_PER_CALL = 14;
const BILLED_VARS_PER_CALL = 10;

/** UTC midnight — a *billing* day, which is not the lake's local day and must not be confused with it. */
export function apiCallDayMs(nowMs: number): number {
  return Math.floor(nowMs / DAY_MS) * DAY_MS;
}

/**
 * Open-Meteo's fractional call weight for one request.
 *
 * `ceil` on the day term because their published example — *"2 weeks of data with 15 weather
 * variables will be calculated as 1.5 API calls, while 4 weeks of data equals 3.0"* — steps at each
 * two-week boundary rather than scaling smoothly. The variable term does scale smoothly, and a
 * request under ten variables is never cheaper than one call.
 */
export function openMeteoCallWeight(variableCount: number, dayCount: number): number {
  const dayTerm = Math.max(1, Math.ceil(dayCount / BILLED_DAYS_PER_CALL));
  const varTerm = Math.max(1, variableCount / BILLED_VARS_PER_CALL);
  return dayTerm * varTerm;
}

/**
 * Add one metered request to today's row for `provider`.
 *
 * ⚠ **Read-modify-write inside a mutation, which is safe here and would not be everywhere.** Convex
 * mutations are serializable, so two concurrent fetches cannot interleave a lost update on the same
 * row. The cost is that every metered call contends on one document per provider per day; at the
 * volumes D158 is watching for (single-digit thousands a day) that is nothing, and if it ever became
 * hot the fix is sharding the row by hour, not abandoning the count.
 *
 * `kept` is what counts as spent toward the ceiling without having been asked, before this call and
 * after it: the part of the day's isochrones still kept for the daily retry.
 */
export async function recordApiCall(
  ctx: MutationCtx,
  provider: string,
  weightedCalls: number,
  nowMs: number,
  kept: { before: number; after: number } = { before: 0, after: 0 },
): Promise<void> {
  const dayMs = apiCallDayMs(nowMs);
  const existing = await ctx.db
    .query('externalApiCalls')
    .withIndex('by_provider_day', (q) => q.eq('provider', provider).eq('dayMs', dayMs))
    .first();
  const before = { calls: existing?.calls ?? 0, weightedCalls: existing?.weightedCalls ?? 0 };
  const after = { calls: before.calls + 1, weightedCalls: before.weightedCalls + weightedCalls };
  if (existing) {
    await ctx.db.patch(existing._id, { ...after, updatedAt: nowMs });
  } else {
    await ctx.db.insert('externalApiCalls', { provider, dayMs, ...after, updatedAt: nowMs });
  }
  await alertOnCrossing(
    ctx,
    provider,
    { calls: before.calls + kept.before, weightedCalls: before.weightedCalls },
    { calls: after.calls + kept.after, weightedCalls: after.weightedCalls },
  );
}

/**
 * **Staff hear when a ceiling is reached** (B07-2): the one call that takes the day's count from
 * under a ceiling to it schedules the staff email, in the meter's own transaction — so it is sent
 * once a UTC day per service, whoever made the call (a cron, a skater), and never twice: a day's row
 * crosses once. Nothing is refused here; the refusals are the callers' (`lib/limits`).
 */
async function alertOnCrossing(
  ctx: MutationCtx,
  provider: string,
  before: { calls: number; weightedCalls: number },
  after: { calls: number; weightedCalls: number },
): Promise<void> {
  if (!(CEILING_PROVIDERS as readonly string[]).includes(provider)) return;
  const ceilingOf = provider as CeilingProvider;
  const unit = CEILING_UNIT[ceilingOf];
  if (ceilingReached(ceilingOf, before[unit]) || !ceilingReached(ceilingOf, after[unit])) return;
  await ctx.scheduler.runAfter(0, internal.operatorAlerts.broadcastToStaff, {
    kind: 'quotaCeiling',
    ref: `ceiling:${provider}`,
    hud: ceilingAlert(ceilingOf, CEILINGS[ceilingOf]),
  });
}

/**
 * Count an Open-Meteo request from inside an **action** (the only context that can fetch).
 *
 * Shared by every Open-Meteo call site — `weather.ts`'s cached hourly fetch and `conditions.ts`'s
 * uncached point lookup — so D158's trigger reads *all* of our traffic rather than the subset that
 * happened to be interesting. The backing mutation lives in `weather.ts` because `lib/` holds
 * helpers, not registered functions.
 *
 * ⚠ **Metering must never take the fetch down with it.** A failure here loses a data point on a
 * budget dashboard; a failure that propagated would blank a weather strip. So it swallows, loudly.
 */
export async function meterOpenMeteo(
  ctx: ActionCtx,
  variableCount: number,
  dayCount: number,
): Promise<void> {
  try {
    await ctx.runMutation(internal.weather.recordOpenMeteoCallMutation, {
      weightedCalls: openMeteoCallWeight(variableCount, dayCount),
      nowMs: Date.now(),
    });
  } catch (err) {
    console.warn('externalApiCalls metering failed (fetch continues)', err);
  }
}

/**
 * The meter's provider key for OpenRouteService (B01-8e, the founder's ruling 7): the in-app
 * drive-time requests only (`isochrones.ts`, one request per recompute of a person's bands). Counted
 * by `isochrones.beginRecompute` in the transaction that allows the request, and not beside the fetch
 * as the others are: that is what keeps a day's under core's `ISOCHRONES`. The laptop's access
 * transform calls ORS too and stays unrecorded (Ma55).
 */
export const ORS_PROVIDER = ISOCHRONE_METERS.asked;

/**
 * The meter's provider key for ORS's walking directions (B07-2): one per `foot-hiking` leg the app
 * asks for (`accessPoints.routeLinkedApproach`). ORS counts its quotas per endpoint, so these are not
 * {@link ORS_PROVIDER}'s drive-time calls and never count toward that ceiling.
 */
export const ORS_DIRECTIONS_PROVIDER = 'ors-directions';

/**
 * Count one walking-directions request from inside an action, just before it is sent, the way
 * {@link meterOpenMeteo} counts Open-Meteo's. Swallows its own failure, loudly.
 */
export async function meterOrsDirections(ctx: MeterCtx): Promise<void> {
  try {
    await ctx.runMutation(internal.accessPoints.recordOrsDirectionsCallMutation, {
      nowMs: Date.now(),
    });
  } catch (err) {
    console.warn('externalApiCalls ORS directions metering failed (the request continues)', err);
  }
}

// ─── The Cost Ledger's meters (B01-8f, D219, ruling 7) ──────────────────────────────────────────
//
// Each must never take its caller down: a lost count is a gap on a cost page; a thrown meter would fail
// a send or a pump tick. So each swallows its own failure, loudly. Nothing here stores or computes a
// dollar: the meters count base units, and the ledger prices them at read (D360).

/**
 * The meter's provider key for Geoapify (B07-2): one per address-suggestion request sent
 * (`geocode.suggest`, the only caller), so its day's ceiling has a count to read. Not a Cost Ledger
 * meter (the ledger reads its own keys, core's `LEDGER_METER_KEYS`).
 */
export const GEOAPIFY_PROVIDER = 'geoapify';

/**
 * Count one Geoapify request from inside the action, just before it is sent, as
 * {@link meterOrsDirections} counts ORS (the backing mutation is `geocode.recordGeoapifyCallMutation`). Swallows its own
 * failure, loudly: a lost count is a gap, never a lost suggestion.
 */
export async function meterGeoapify(ctx: MeterCtx): Promise<void> {
  try {
    await ctx.runMutation(internal.geocode.recordGeoapifyCallMutation, { nowMs: Date.now() });
  } catch (err) {
    console.warn('externalApiCalls Geoapify metering failed (the request continues)', err);
  }
}

/** Resend: one per email Resend accepted (`lib/resend.ts`' `sendEmailOutcome`). */
export const RESEND_PROVIDER = 'resend';
/** Fly: the cut Machines' settled time, ms, on the UTC day the pump flushed it. */
export const FLY_PROVIDER = 'fly';
/** R2: bytes stored across the account's buckets, the day's last reading (a level, not a sum). */
export const R2_PROVIDER = 'r2';

/** What an action-side meter needs: only to run its backing mutation. */
export type MeterCtx = Pick<ActionCtx, 'runMutation'>;

/** Why {@link recordUsage} refused a quantity: the meters' quantities are whole base units. */
export const USAGE_NOT_WHOLE = 'A metered quantity is a whole number of base units, zero or more.';

/**
 * Add `quantity` base units to the UTC day's row for `provider` (`mode: 'add'`, Fly's ms), or set the
 * day's reading (`mode: 'set'`, R2's bytes: a level, so the day's newest reading wins and an older one
 * arriving late is dropped), beside the row's `calls` (+1 a record: flushes that settled time, or
 * readings taken). Read-modify-write, as {@link recordApiCall}: one `by_provider_day` read and one
 * write. Throws {@link USAGE_NOT_WHOLE} on a quantity that isn't a non-negative safe integer — its
 * callers ({@link meterFly}, `ledgerMeters.recordR2Storage`) round and check first, and swallow.
 *
 * `weightedCalls` is required by the table and means nothing for these two meters, so a new row
 * carries `0` and a patch leaves it alone (core's `rollupMeterMonth` reads `quantity` for both).
 */
export async function recordUsage(
  ctx: MutationCtx,
  provider: typeof FLY_PROVIDER | typeof R2_PROVIDER,
  usage: { quantity: number; mode: 'add' | 'set'; nowMs: number },
): Promise<void> {
  const { quantity, mode, nowMs } = usage;
  if (!Number.isSafeInteger(quantity) || quantity < 0) throw new Error(USAGE_NOT_WHOLE);
  const dayMs = apiCallDayMs(nowMs);
  const existing = await ctx.db
    .query('externalApiCalls')
    .withIndex('by_provider_day', (q) => q.eq('provider', provider).eq('dayMs', dayMs))
    .first();
  if (existing) {
    // A level's reading older than the one already kept is stale: the day keeps its newest.
    if (mode === 'set' && nowMs < existing.updatedAt) return;
    const next = mode === 'add' ? (existing.quantity ?? 0) + quantity : quantity;
    if (!Number.isSafeInteger(next)) throw new Error(USAGE_NOT_WHOLE);
    await ctx.db.patch(existing._id, {
      calls: existing.calls + 1,
      quantity: next,
      updatedAt: nowMs,
    });
    return;
  }
  await ctx.db.insert('externalApiCalls', {
    provider,
    dayMs,
    calls: 1,
    weightedCalls: 0,
    quantity,
    updatedAt: nowMs,
  });
}

/**
 * Count Fly machine time inside the pump's own flush (`imageryLive.ts`' `Ledger.flush`, the mutation
 * that adds `imageryCounts.machineMs`): the settled ms, rounded to a whole ms, added to the `fly` row
 * of the UTC day the flush ran — the same `now` the flush stamps on each attempt's `settledAt`, so a
 * Machine that ran across midnight lands wholly on the day it settled (the design's rule; never split).
 * One read and one write a flush that settled time; nothing for `ms ≤ 0`.
 *
 * **Never double counted.** The count is written in the flush's own transaction, so it commits or
 * rolls back with the attempts it closes: Convex's retry of a conflicted mutation replays the whole
 * transaction, never half of it, and a settle sent twice finds its attempt no longer `cutting` and adds
 * no time to the ledger for it (`imageryLive.settleMany`'s guard), so the meter sees nothing twice.
 *
 * Never throws: a failure here is a gap in the ledger, never a failed pump tick.
 */
export async function meterFly(ctx: MutationCtx, ms: number): Promise<void> {
  const quantity = Math.round(ms);
  if (!(quantity > 0)) return;
  try {
    await recordUsage(ctx, FLY_PROVIDER, { quantity, mode: 'add', nowMs: Date.now() });
  } catch (err) {
    console.warn('externalApiCalls Fly metering failed (the flush continues)', err);
  }
}

/**
 * Count one email Resend accepted, from the sending action (its backing mutation is
 * `ledgerMeters.recordResendSend`). Called by `sendEmailOutcome` only on a 2xx — after the email has
 * left, so it can't delay or stop one; a send skipped for want of a key, refused, rate limited past its
 * retries, timed out or answered 5xx is never counted. Swallows its own failure, loudly, as
 * {@link meterOrsDirections}.
 */
export async function meterResend(ctx: MeterCtx, providerCount?: number): Promise<void> {
  try {
    await ctx.runMutation(internal.ledgerMeters.recordResendSend, {
      nowMs: Date.now(),
      ...(providerCount !== undefined ? { providerCount } : {}),
    });
  } catch (err) {
    console.warn('externalApiCalls Resend metering failed (the email was sent)', err);
  }
}

/**
 * **One received email on the Cost Ledger's Resend row, once** — the provider bills received mail
 * against the same quota as sent (B06 plan §7), once per email, however many of our inboxes file it.
 * Called from each inbox's accept (support's ledger, the group archive), inside the transaction that
 * writes that inbox's row for `emailId`, which runs once per email id. The email is counted by the
 * first inbox to accept it: one that finds the email already in the `other` inbox's table counts
 * nothing. A failed meter is a gap on a cost page, never a lost email.
 */
export async function meterReceivedEmail(
  ctx: MutationCtx,
  emailId: string,
  now: number,
  other: 'supportInbound' | 'groupMail',
): Promise<void> {
  try {
    const counted = await ctx.db
      .query(other)
      .withIndex('by_email_id', (q) => q.eq('emailId', emailId))
      .first();
    if (counted !== null) return;
    await recordApiCall(ctx, RESEND_PROVIDER, 1, now);
  } catch (err) {
    console.warn('externalApiCalls Resend metering failed (the email was accepted)', err);
  }
}
