/**
 * Bounties (D10/D17/D44) — "someone wants fresh eyes on this lake." A request, not safety content, so
 * reputation never gates who may post; the only junk controls are a **freshness gate** (no bounty on a
 * body that already has fresh eyes, decision 8) and a **rolling per-requester cap** (decision 7). Both
 * gates are pure `@skating/core` functions, re-enforced here at the trust boundary.
 *
 * Lifecycle: `open` → `fulfilled` (the requester thumbs a fulfilling report helpful), `canceled` (the
 * requester cancels), or `expired` (the sweep, past `expiresAt`). The reward is a **separate currency**
 * (`bountyPoints`, decision 11): fulfilling awards `bounties.rewardPoints` to the *report author*, never
 * touching `reputationPoints`, so trust stays purely about report/hazard accuracy.
 *
 * The GPS-skate half of eligibility (D44) is dark until Phase 08; Phase 06 fans out to authors who
 * *reported* on the body recently.
 */

import {
  BOUNTY_DAILY_WINDOW_MS,
  BOUNTY_ELIGIBILITY_WINDOW_HOURS,
  BOUNTY_FRESH_MAX_MULTIPLIER,
  BOUNTY_FRESH_MAX_REPORTS,
  BOUNTY_REOPEN_FREEZING_DEGREE_HOURS,
  BOUNTY_REOPEN_THAW_DEGREE_HOURS,
  bandForCoord,
  bandWithinRadius,
  bboxIntersects,
  bountyFreshWindowHours,
  DEFAULT_BOUNTY_LIFETIME_MS,
  DEFAULT_BOUNTY_REWARD_POINTS,
  driveOrigin,
  effectiveBountyLimitOf,
  type FeedAuthor,
  FRESH_REPORT_HOURS,
  haversineMeters,
  isActive,
  isDriveTimeBand,
  isLeaving,
  isLimitRefusal,
  isMinor,
  isTravelBaseActive,
  memberSubAreaIds,
  reportSuppressesBounty,
  shownAudience,
  shownQuality,
  viewerDriveTime,
  type WeatherSinceSummary,
  weatherExplainsIceChange,
  withinDailyBountyLimit,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  action,
  internalMutation,
  internalQuery,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import {
  canReceiveNotifications,
  getCurrentProfile,
  requireContributor,
  requireProfile,
} from './lib/auth';
import { publicAuthor } from './lib/authorView';
import { resolveSurvivor } from './lib/bodies';
import { isListed } from './lib/listing';
import { enqueueActorNotification } from './lib/notificationQueue';
import { marksCache, rowMarks } from './lib/reportMarks';
import { loadBlockedAuthorIds } from './lib/reportVisibility';
import { awardPointEvent, checkAndAwardBadges, tallyThumbs, trustClassFor } from './lib/reputation';
import { bodyWeatherCell } from './lib/sampling';
import { takeCapped, takeCappedResult } from './lib/scan';
import { seedSideOf } from './lib/seedPeople';
import { signedOut } from './lib/signedIn';
import { bbox, latLng } from './lib/validators';
import { type ChainPage, type ChainPageResult, runChainTick } from './retentionChain';
import { subAreaDriveCoordFor } from './subAreas';
import { personWeatherGate, resolveWeatherSince } from './weather';

const HOUR_MS = 60 * 60 * 1000;

/**
 * Hard ceiling on the `listOpen` index scan (decision 13 browse surface). The open-bounty set is small
 * and bounded by design (≤3 open per requester in a rolling 24h × a ~30-day lifetime), so a plain
 * `by_status_expires` scan is read-cap-safe — unlike the water-body centroid viewport path (since
 * reads scale with search *area* (see roadmap → Later/deferred: `listInViewport` hardening). If the
 * live open set ever approaches this cap we log the truncation (never silent, D5) and would then add a
 * dedicated bounties cell index; at alpha scale it never bites.
 */
const OPEN_BOUNTY_SCAN_CAP = 200;
/** Bounties the expiry cron retires per page; a full page continues itself (A01, D380). */
const EXPIRE_SWEEP_CAP = 500;
/**
 * Reports the freshness gate weighs for one body+window (A01). It bounds more than the index scan: the
 * gate does an author `get` + a `tallyThumbs` scan **per report**, so this is really a cap on read
 * fan-out, and it can't simply be raised — 1,000 here would be ~2,000+ reads on its own.
 */
const RECENT_REPORT_SCAN_CAP = 200;

/**
 * Visible reports on a body with a skate-end at or after `cutoff` — the input to both create gates —
 * **newest first**, plus whether the cap is what stopped us.
 *
 * `.order('desc')` is not a convenience: the index runs ascending on `skateEndTime`, so a `take(cap)`
 * on it would retain the *oldest* rows in the window, and both callers want the newest. A busy body
 * would then have hidden its freshest report from the suppression gate (letting a bounty be opened on
 * ice someone just skated) and notified only the people who reported longest ago. Reversed, the cap
 * drops the oldest candidates instead (A01, Greptile PR #27).
 */
async function recentReports(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  cutoff: number,
  /**
   * Narrow to one named sub-area (A02 / D60). **This has to happen at the index, not after it.**
   * Filtering a body-level result down to a bay afterwards would keep the cap at body scale while
   * shrinking the useful sample: on Champlain the gate could saturate on 200 reports from Burlington
   * Bay and — since a saturated scan blocks — reject a perfectly good Malletts Bay bounty every
   * time. Scoped at the index, the cap applies to the set the gate actually judges.
   */
  subAreaId?: Id<'waterBodySubAreas'>,
): Promise<{ reports: Doc<'reports'>[]; truncated: boolean }> {
  // `takeCappedResult`, not `takeCapped`: the boundary has to be exact here, because `truncated` is
  // what turns into a block. A body with *exactly* the cap's worth of reports is a complete scan,
  // and reading it as a truncation would reject a valid bounty (Greptile PR #27).
  if (subAreaId === undefined) {
    const { rows: reports, truncated } = await takeCappedResult(
      ctx.db
        .query('reports')
        .withIndex('by_water_body_moderation_and_skate_end_time', (q) =>
          q
            .eq('waterBodyId', waterBodyId)
            .eq('moderationStatus', 'visible')
            .gte('skateEndTime', cutoff),
        )
        .order('desc'),
      RECENT_REPORT_SCAN_CAP,
      `bounties.recentReports(${waterBodyId})`,
    );
    return { reports, truncated };
  }
  // The bay half reads the `reportSubAreas` join (A09): a spanning report satisfies a bounty on
  // *either* bay it was skated in (D175), and only the join can find it under its second one. The
  // join mirrors `moderationStatus` and `skateEndTime` so the gate and the window stay in the index,
  // for the same reason as above; the survivors are then hydrated one `get` per row, which the cap
  // already bounds.
  const { rows: joined, truncated } = await takeCappedResult(
    ctx.db
      .query('reportSubAreas')
      .withIndex('by_sub_area_moderation_skate_end', (q) =>
        q.eq('subAreaId', subAreaId).eq('moderationStatus', 'visible').gte('skateEndTime', cutoff),
      )
      .order('desc'),
    RECENT_REPORT_SCAN_CAP,
    `bounties.recentReports(${subAreaId})`,
  );
  const reports: Doc<'reports'>[] = [];
  for (const row of joined) {
    const report = await ctx.db.get(row.reportId);
    if (report && report.moderationStatus === 'visible') reports.push(report);
  }
  return { reports, truncated };
}

/**
 * One recent report weighed by the **base (weather-free)** freshness gate. Both the freshness query
 * (which fetches each suppressor's weather) and the transactional create-check (which re-decides at
 * commit) work from these. Carries `reportId` so a weather verdict can be tied back to its report, and
 * `windowH` so the analytics log can record the window the gate *actually applied* rather than the
 * base constant (Phase 07-2 — that pair is one dot on the suppression scatter).
 */
interface EvaluatedReport {
  reportId: Id<'reports'>;
  skateEndTime: number;
  netThumbs: number;
  trustClass: ReturnType<typeof trustClassFor>;
  /** The trust/thumbs-weighted freshness window applied to this report, in hours. */
  windowH: number;
}

/**
 * The body's baseline (weather-free) freshness verdict: recent visible reports, newest-first, each
 * weighted by author trust + net thumbs.
 *
 * `suppressors` are the ones that suppress **without** weather, capped at `BOUNTY_FRESH_MAX_REPORTS`.
 * Weather only ever *shrinks* a report's freshness window (a big freeze/thaw **reopens** a bounty,
 * D56), so a report that doesn't suppress even weather-free can never suppress with it — dropping it
 * is safe and bounds both the action's weather fetch and this scan. Reads only, so it's shared by the
 * `bountyFreshnessInputs` query and the `createChecked` mutation (§7c).
 *
 * **Why stopping at ten suppressors can't hide an eleventh** (Greptile PR #27, round 6). `createChecked`
 * may allow a bounty when weather reopened every suppressor it was given — so the cap would be unsafe
 * if an older, unweighed suppressor could still be blocking. It can't be: a report's reopen verdict is
 * read over `[skateEndTime, now]`, an older report's window strictly contains a newer one's, and both
 * degree-hour integrals only accumulate. So if the ten newest suppressors were all reopened, anything
 * older was too — reopening is *monotone in report age*.
 *
 * That is a real dependency on arithmetic living in another package, so it is pinned by a property
 * test rather than assumed: `weather.test.ts` → "is monotone in window length". If either integral
 * ever gains a term that can decrease with more data (a net figure, a mean, a recency weighting) that
 * test fails, and this cap has to be revisited with it.
 *
 * `newest` is the freshest recent report **whether or not it suppresses** — carried purely for the
 * gate log (Phase 07-2). Without it the suppression scatter would only ever plot blocked attempts, and
 * "dots below the line = allowed" would be empty by construction: an allowed attempt usually has no
 * suppressors at all, so the closest call is the only honest reference point it has.
 *
 * Newest-first matters twice: the freshest suppressor has the shortest weather window (most robust to
 * a reopen), and capping on *suppressors* rather than raw recency stops a strong OLDER read from being
 * crowded out of the cap by fresher-but-expired reads (the newest-N-of-all bug).
 *
 * **`truncated` is how the scan cap stops being able to give a wrong answer.** Newest-first is only a
 * *heuristic* for "most likely to suppress": a report's window stretches with author trust and thumbs
 * (up to 3× base) and shrinks to as little as zero, so a trusted read from four days ago can outlast
 * 200 newer throwaway ones. Once the cap has bitten, "nothing here suppresses" is a statement about
 * the prefix we read, not about the body — so the caller blocks instead of allowing (Greptile PR #27).
 * Raising the cap wouldn't fix it; only reading every report in the window would, and the per-report
 * author + thumbs reads make that the unbounded scan this phase exists to retire.
 *
 * The first cut of this rule tried to be clever — block only when the scan truncated *and* found no
 * suppressor at all — and left a hole exactly where the logic gets interesting: a truncated scan whose
 * suppressors were all weather-reopened has no blocker either, and weather says nothing about the
 * reports past the cap. So the flag is now the raw truncation, and the decision is made *after* the
 * reopen set is applied. **A truncated scan cannot clear a body, however the scanned rows resolve.**
 *
 * Blocking is also the right *product* answer, not just the safe one. A body with 200+ visible reports
 * inside six days demonstrably has fresh eyes on it, which is the exact thing a bounty asks for.
 */
async function evaluateFreshness(
  ctx: QueryCtx,
  body: Doc<'waterBodies'>,
  now: number,
  /** Narrow the gate to a named sub-area (A02 / D60) — see `recentReports`. */
  subAreaId?: Id<'waterBodySubAreas'>,
): Promise<{
  suppressors: EvaluatedReport[];
  newest: EvaluatedReport | null;
  /** The scan cap bit, so reports in the window went unexamined — no verdict from this is conclusive. */
  truncated: boolean;
}> {
  const maxWindowMs = FRESH_REPORT_HOURS * BOUNTY_FRESH_MAX_MULTIPLIER * HOUR_MS;
  // Already newest-first — `recentReports` scans the index descending, which is also what makes its
  // cap drop the oldest rather than the freshest.
  const { reports: newestFirst, truncated } = await recentReports(
    ctx,
    body._id,
    now - maxWindowMs,
    subAreaId,
  );

  const suppressors: EvaluatedReport[] = [];
  let newest: EvaluatedReport | null = null;
  for (const r of newestFirst) {
    if (suppressors.length >= BOUNTY_FRESH_MAX_REPORTS) break;
    const author = await ctx.db.get(r.authorId);
    const { helpful, unhelpful } = await tallyThumbs(ctx, 'report', r._id);
    const netThumbs = helpful - unhelpful;
    const trustClass = author ? trustClassFor(author, now) : null;
    const evaluated: EvaluatedReport = {
      reportId: r._id,
      skateEndTime: r.skateEndTime,
      netThumbs,
      trustClass,
      windowH: bountyFreshWindowHours(FRESH_REPORT_HOURS, { netThumbs, trustClass }),
    };
    // The list is newest-first, so the first report we weigh is the freshest one on the body.
    newest ??= evaluated;
    if (
      !reportSuppressesBounty(r.skateEndTime, now, FRESH_REPORT_HOURS, { netThumbs, trustClass })
    ) {
      continue;
    }
    suppressors.push(evaluated);
  }
  if (truncated) {
    console.warn(
      `bounties.evaluateFreshness(${subAreaId ?? body._id}): hit the ${RECENT_REPORT_SCAN_CAP}-report scan cap, so an older long-window report may be unweighed — blocking rather than guessing (D5/A01).`,
    );
  }
  return { suppressors, newest, truncated };
}

/**
 * Is this requester under the rolling per-requester open-bounty cap (decision 7)? Returns a boolean
 * rather than throwing so the **caller** decides what a rejection means: the pre-weather gate
 * (`bountyFreshnessInputs`) uses it to skip the Open-Meteo round-trip for a caller who'd be rejected
 * anyway, and `createChecked` — the transactional authority, since a concurrent create could fill the
 * cap after the pre-check — uses it to record a `capped` gate event before returning the rejection.
 * (A thrown mutation rolls its writes back, so the log has to happen on a path that commits.)
 */
async function underOpenBountyCap(
  ctx: QueryCtx,
  requester: Doc<'profiles'>,
  now: number,
): Promise<{ ok: boolean; limit: number }> {
  const limit = effectiveBountyLimit(requester);
  const open = await ctx.db
    .query('bounties')
    .withIndex('by_requester_status', (q) =>
      q.eq('requesterId', requester._id).eq('status', 'open'),
    )
    .collect();
  return {
    ok: withinDailyBountyLimit(
      open.map((b) => b.createdAt),
      now,
      limit,
      BOUNTY_DAILY_WINDOW_MS,
    ),
    limit,
  };
}

/**
 * The open-bounty cap that applies to one requester (A02) — their `activeBountyPostLimit` if a
 * moderator set one, else the global constant.
 *
 * Exported because the **clients read it too**: both `BountyForm`s used to hardcode
 * `MAX_OPEN_BOUNTIES_PER_DAY` into their "Up to 3 open bounties at a time" line, which would have
 * made the form lie to precisely the one user the limit applies to. A restricted user is being told
 * a rule; the rule they're told has to be theirs.
 */
export function effectiveBountyLimit(profile: Doc<'profiles'>): number {
  // One rule with People's rights row and the limit's reason (`@skating/core` `effectiveBountyLimitOf`).
  return effectiveBountyLimitOf(profile.activeBountyPostLimit);
}

/** The user-facing rejection copy for each gate verdict — one place, so the action and tests agree. */
const GATE_MESSAGES = {
  suppressed: 'This lake already has fresh eyes — no bounty needed',
  capped: (limit: number) =>
    `You already have ${limit} open ${limit === 1 ? 'bounty' : 'bounties'} — the most you can have at once`,
  blocked: 'Your account cannot post bounties right now',
} as const;

/**
 * Append the gate's verdict to `bountyGateEvents` (Phase 07-2). Called on **every** attempt, including
 * both rejections — that's the entire point of the table: the suppression window and the daily cap are
 * invisible constants until you can see the attempts they blocked. `decidingReport` is the blocker
 * when suppressed and the closest call when allowed, so each row is one (age, window) dot on the
 * scatter the roadmap asks for.
 */
async function logGateEvent(
  ctx: MutationCtx,
  args: {
    waterBodyId: Id<'waterBodies'>;
    requesterId: Id<'profiles'>;
    decision: 'allowed' | 'suppressed' | 'capped';
    decidingReport: EvaluatedReport | null;
    weatherReopened: boolean;
    /** The cap this attempt was judged against — see `bountyGateEvents.appliedLimit`. */
    appliedLimit: number;
    now: number;
  },
): Promise<void> {
  const r = args.decidingReport;
  await ctx.db.insert('bountyGateEvents', {
    waterBodyId: args.waterBodyId,
    requesterId: args.requesterId,
    decision: args.decision,
    weatherReopened: args.weatherReopened,
    appliedLimit: args.appliedLimit,
    ...(r
      ? {
          decidingReportId: r.reportId,
          reportAgeH: Math.max(0, (args.now - r.skateEndTime) / HOUR_MS),
          appliedWindowH: r.windowH,
          netThumbs: r.netThumbs,
          ...(r.trustClass !== null ? { trustClass: r.trustClass } : {}),
        }
      : {}),
    createdAt: args.now,
  });
}

/**
 * The decay-freshness gate's DB inputs (Phase 10 / §7c): the body's weather sample point + its baseline
 * suppressors (newest-first, read-bounded), each carrying its `reportId`. The action fetches each
 * candidate's **weather-since** to decide which weather has likely reopened; the final fresh-eyes verdict
 * is re-made transactionally in `createChecked`, so a suppressor that lands mid-fetch can't slip through.
 *
 * Returns a **verdict, not a throw**, for the two outcomes the analytics log cares about (Phase 07-2):
 * `unavailable` (body missing/unlisted — `createChecked` raises the proper error) and `capped`. The cap
 * used to throw right here; it now short-circuits instead, so the attempt still reaches a mutation that
 * can record it. The resource guard the throw provided is preserved exactly — a capped caller skips the
 * per-report Open-Meteo fetch loop, it just gets counted on the way out. Genuine *auth* failures (no
 * profile, suspended/banned, minor) still throw: they aren't gate tuning signals, they're rejections.
 */
export const bountyFreshnessInputs = internalQuery({
  args: { waterBodyId: v.id('waterBodies'), subAreaId: v.optional(v.id('waterBodySubAreas')) },
  handler: async (ctx, { waterBodyId, subAreaId }) => {
    const now = Date.now();
    // Authorize BEFORE any weather I/O (§7c security). This query is the action's first step, so gating
    // it here means an authenticated-but-ineligible caller — no profile, suspended/banned (`requireProfile`),
    // a minor, or an account pending deletion (`requireContributor`) — is rejected before we drive any
    // per-report Open-Meteo fetch + cache write on the app's shared free-tier quota. `createChecked`
    // re-asserts the same gate at write time as the transactional authority (defense in depth); this
    // pre-gate just stops rejected callers from burning external I/O.
    const profile = await requireContributor(ctx);
    if (isMinor(profile.dateOfBirth, now)) {
      throw new ConvexError('Users under 18 cannot post bounties');
    }
    const body = await resolveSurvivor(ctx, waterBodyId);
    if (!body || !isListed(body)) return { status: 'unavailable' as const };
    // The rolling open-bounty cap, BEFORE the action's weather loop: a capped requester would be
    // rejected by `createChecked` regardless, so don't let repeated capped requests drive per-report
    // Open-Meteo fetches + cache writes first (§7c resource guard).
    if (!(await underOpenBountyCap(ctx, profile, now)).ok) return { status: 'capped' as const };
    // A sub-area bounty samples weather at the point nearest the *bay*, not the lake's centroid —
    // on a body big enough to need sample points at all, the two can be an hour of driving apart.
    const subArea = subAreaId ? await ctx.db.get(subAreaId) : null;
    if (
      subAreaId &&
      (!subArea || subArea.waterBodyId !== body._id || subArea.removedAt !== undefined)
    ) {
      return { status: 'unavailable' as const };
    }
    // Anchored on the sub-area when the bounty names one — a bay is what people skate, and on a
    // giant it is a different weather cell from mid-lake (D152 / A06h hole 2).
    const cell = bodyWeatherCell(body, 'browse', subArea?.centroid ?? body.centroid);
    const { suppressors, truncated } = await evaluateFreshness(ctx, body, now, subAreaId);
    // A truncated scan is going to be blocked by `createChecked` no matter what the weather says, so
    // don't spend Open-Meteo calls establishing it. Same resource-guard reasoning as the cap check
    // above: the transactional authority still re-decides, this just stops the pointless fetch.
    if (truncated) return { status: 'suppressed' as const };
    return {
      status: 'ok' as const,
      cell,
      reports: suppressors.map((s) => ({ reportId: s.reportId, skateEndTime: s.skateEndTime })),
    };
  },
});

/** The summary, or `null` (unknown) when the person's weather gate held the fetch back. */
async function weatherOrUnknown(
  fetch: () => Promise<WeatherSinceSummary | null>,
): Promise<WeatherSinceSummary | null> {
  try {
    return await fetch();
  } catch (err) {
    if (err instanceof ConvexError && isLimitRefusal(err.data)) return null;
    throw err;
  }
}

/**
 * Post a bounty on a body (decision 7). An **action** (Phase 10 / §7c) so the freshness gate can consult
 * the weather: for each recent report it fetches the weather-since and asks whether that plausibly changed
 * the ice — a big freeze/thaw **reopens** bounties sooner (D56). The weather-aware verdict is then handed to
 * `createChecked`, which does the auth/minor/cap checks + insert (a mutation can't fetch, so the two split).
 */
export const create = action({
  args: {
    waterBodyId: v.id('waterBodies'),
    /** Narrow the ask to one named bay (A02 / D60) — see `bounties.subAreaId` in the schema. */
    subAreaId: v.optional(v.id('waterBodySubAreas')),
  },
  handler: async (ctx, { waterBodyId, subAreaId }): Promise<Id<'bounties'>> => {
    // Cheap anonymous-caller reject BEFORE the runQuery round-trip — a fully unauthenticated request never
    // even hits the DB. The full posting eligibility (profile exists, active, adult) is then enforced inside
    // `bountyFreshnessInputs` below, which runs before any Open-Meteo fetch, so an authenticated-but-
    // ineligible caller can't drive external weather I/O either. `createChecked` re-asserts at write time.
    if (!(await ctx.auth.getUserIdentity())) throw new ConvexError('Not signed in');
    const now = Date.now();
    const inputs = await ctx.runQuery(internal.bounties.bountyFreshnessInputs, {
      waterBodyId,
      ...(subAreaId !== undefined ? { subAreaId } : {}),
    });

    // Weather only ever REOPENS a bounty (it shrinks a suppressor's freshness window, D56) — it never
    // *creates* suppression. So the action's only job is to find which baseline suppressors the weather
    // has likely cleared; the actual fresh-eyes decision is re-made transactionally in `createChecked`
    // against the reports as they exist at commit. That closes the read-in-action / write-in-mutation
    // TOCTOU (§7c): a suppressing report that lands mid-fetch is seen by the mutation, not the action,
    // and — absent from this reopened set — correctly blocks the bounty instead of slipping through.
    //
    // Each exemption carries the `skateEndTime` the verdict was computed against: a report edited to a
    // LATER skate time between here and the commit has a *shorter* weather window that may no longer
    // justify the reopen, so `createChecked` only honors the exemption when the timestamp still matches.
    const weatherReopenedReports: { reportId: Id<'reports'>; skateEndTime: number }[] = [];
    if (inputs.status === 'ok') {
      // The asker's weather fetches are theirs (B07-2): gated like any weather they open. Held back —
      // their day's lookups spent, or Open-Meteo's ceiling reached — a report's weather reads as
      // unknown, which never reopens, exactly as a failed fetch does.
      const gate = personWeatherGate(ctx);
      for (const r of inputs.reports) {
        const summary = await weatherOrUnknown(() =>
          resolveWeatherSince(ctx, inputs.cell, r.skateEndTime, now, undefined, gate),
        );
        // Only trust the weather signal when we actually have data; a failed fetch (`null`) or empty
        // window ⇒ no reopen (fail-open — a fetch miss never opens a bounty, it just leaves the report
        // suppressing via recency × thumbs × trust in the mutation).
        const reopened =
          summary && summary.hours > 0
            ? weatherExplainsIceChange(summary, {
                // A HIGHER bar than the contradiction check's default — one ordinary freezing night must
                // not reopen a well-corroborated report's bounty (§7c). Admin-tunable in Phase 07.
                freezingDegreeHours: BOUNTY_REOPEN_FREEZING_DEGREE_HOURS,
                thawDegreeHours: BOUNTY_REOPEN_THAW_DEGREE_HOURS,
              })
            : false;
        if (reopened) {
          weatherReopenedReports.push({ reportId: r.reportId, skateEndTime: r.skateEndTime });
        }
      }
    }
    // `createChecked` **returns** its gate verdict rather than throwing it, so the rejection commits
    // alongside the `bountyGateEvents` row that records it (a thrown mutation rolls its writes back —
    // which would have made the two most interesting decisions, `suppressed` and `capped`, the two the
    // analytics could never see). The action turns a rejection back into the user-facing error here,
    // after the log has landed.
    const result = await ctx.runMutation(internal.bounties.createChecked, {
      waterBodyId,
      ...(subAreaId !== undefined ? { subAreaId } : {}),
      weatherReopenedReports,
    });
    if (!result.ok) throw new ConvexError(result.message);
    return result.bountyId;
  },
});

/** What the gate decided — `ok` carries the new bounty, a rejection carries its user-facing copy. */
type CreateOutcome =
  | { ok: true; bountyId: Id<'bounties'> }
  | { ok: false; decision: 'suppressed' | 'capped'; message: string };

/**
 * Finish a bounty create once the action has fetched weather: `requireProfile`, **reject minors**, honor
 * the rolling open-bounty cap + freshness gate (decision 7/8), insert, and fan out `bounty_request`
 * notices. Internal — only `create` (the action) calls it, passing the reports weather has likely reopened.
 *
 * **The two gate rejections return instead of throwing** (Phase 07-2). Every attempt appends a
 * `bountyGateEvents` row, and a thrown mutation rolls its writes back — so a throwing gate could only
 * ever log the attempts it *allowed*, which is precisely the half that can't tell you whether
 * `FRESH_REPORT_HOURS` or `MAX_OPEN_BOUNTIES_PER_DAY` is set right. The caller re-raises. Auth failures
 * (no profile, minor, missing body) still throw — those are errors, not tuning signals.
 *
 * The cap is now checked **before** freshness (it used to be after). Two reasons: the cap is the
 * unambiguous reason when both apply, so it's the more actionable message; and the weather pass is
 * skipped for a capped caller, which would leave the freshness verdict computed without its exemptions
 * and mislabel the event as `suppressed`.
 */
export const createChecked = internalMutation({
  args: {
    waterBodyId: v.id('waterBodies'),
    subAreaId: v.optional(v.id('waterBodySubAreas')),
    /**
     * Reports the action's weather pass determined are likely reopened (ice changed since), each tagged
     * with the `skateEndTime` its weather window was computed against so the exemption can be revalidated
     * against the current report at commit (§7c).
     */
    weatherReopenedReports: v.array(
      v.object({ reportId: v.id('reports'), skateEndTime: v.number() }),
    ),
  },
  handler: async (
    ctx,
    { waterBodyId, subAreaId, weatherReopenedReports },
  ): Promise<CreateOutcome> => {
    const profile = await requireContributor(ctx);
    const now = Date.now();
    if (isMinor(profile.dateOfBirth, now)) {
      throw new ConvexError('Users under 18 cannot post bounties');
    }

    const body = await resolveSurvivor(ctx, waterBodyId);
    // Active, not merely listed (A07b): a bounty asks other people to go there, which is the one
    // thing a dormant or removed body must not do.
    if (!body || !isListed(body)) throw new ConvexError('Water body not found');
    if (!isActive(body)) {
      throw new ConvexError(
        'This lake isn\u2019t on the active map, so a bounty can\u2019t send anyone there.',
      );
    }
    // Re-check the bay at write time, not just in the action: a moderator could have delisted it (or
    // a merge repointed it) during the Open-Meteo round-trip, and a bounty on an unreachable bay is
    // one nobody can see to fulfill.
    if (subAreaId !== undefined) {
      const subArea = await ctx.db.get(subAreaId);
      if (!subArea || subArea.waterBodyId !== body._id || subArea.removedAt !== undefined) {
        throw new ConvexError('That sub-area is not available');
      }
    }

    // Rolling per-requester cap (decision 7), re-checked transactionally here — the pre-weather gate
    // already short-circuited obviously-capped callers, but a concurrent create could have filled the
    // cap since. Checked before freshness so the recorded decision names the unambiguous reason.
    const cap = await underOpenBountyCap(ctx, profile, now);
    if (!cap.ok) {
      await logGateEvent(ctx, {
        waterBodyId: body._id,
        requesterId: profile._id,
        decision: 'capped',
        decidingReport: null,
        weatherReopened: false,
        appliedLimit: cap.limit,
        now,
      });
      return {
        ok: false,
        decision: 'capped',
        // The message names the number, because "the maximum" is unhelpful to someone whose maximum
        // isn't everyone else's — and `0` needs saying outright rather than reading as a bug.
        message: cap.limit === 0 ? GATE_MESSAGES.blocked : GATE_MESSAGES.capped(cap.limit),
      };
    }

    // Freshness gate (decision 8), re-evaluated **transactionally** here (§7c) rather than trusting the
    // action's snapshot: recompute the body's baseline suppressors from the reports *as they exist now*
    // and block on any the action did NOT clear as weather-reopened. Because weather only ever reopens
    // (never creates) suppression, a suppressor absent from the reopened set is genuine fresh eyes —
    // including a report that landed during the action's Open-Meteo round-trip, whose near-zero weather
    // window means its baseline verdict already equals its weather-aware one. This closes the read-in-
    // action / write-in-mutation race that could otherwise persist an ineligible bounty (+ fan out notices).
    //
    // The exemption is keyed on `reportId:skateEndTime`, not id alone: if a report's `skateEndTime` was
    // edited later after the weather verdict was computed, its window is now shorter and may no longer
    // justify the reopen, so the stale exemption is dropped and the (now-fresher) report suppresses again.
    const reopened = new Set(weatherReopenedReports.map((r) => `${r.reportId}:${r.skateEndTime}`));
    const { suppressors, newest, truncated } = await evaluateFreshness(ctx, body, now, subAreaId);
    const blocking = suppressors.find((c) => !reopened.has(`${c.reportId}:${c.skateEndTime}`));
    // `truncated` means reports in the window went unexamined, so "nothing suppresses" is unproven
    // rather than established — an older high-trust report (up to a 3× window) could sit just past
    // the cap. Block on the unknown: the failure it prevents (a bounty on ice that already has fresh
    // eyes) is a wrong answer, and a body carrying 200+ visible reports in six days is one nobody
    // needs to be asked to go look at (Greptile PR #27).
    //
    // Tested *here*, after the reopen set is applied, and not as "truncated with no suppressors"
    // back in `evaluateFreshness`: a truncated scan whose every suppressor was weather-reopened has
    // no blocker either, and a freeze clearing the reports we *did* read says nothing about the ones
    // we didn't. Whatever the scanned rows resolve to, a truncated scan can't clear the body.
    if (blocking || truncated) {
      await logGateEvent(ctx, {
        waterBodyId: body._id,
        requesterId: profile._id,
        decision: 'suppressed',
        decidingReport: blocking ?? newest,
        weatherReopened: false,
        appliedLimit: cap.limit,
        now,
      });
      return { ok: false, decision: 'suppressed', message: GATE_MESSAGES.suppressed };
    }

    // An allow that had suppressors is exactly the weather-reopen case (D56): the base gate would have
    // blocked this, and a freeze/thaw since cleared every blocker. That share, over time, is the only
    // evidence for whether BOUNTY_REOPEN_FREEZING/THAW_DEGREE_HOURS ever fire in the real world.
    await logGateEvent(ctx, {
      waterBodyId: body._id,
      requesterId: profile._id,
      decision: 'allowed',
      appliedLimit: cap.limit,
      // The report the verdict turned on: the newest suppressor weather cleared, or — when nothing
      // suppressed at all — the freshest report on the body, i.e. the closest this attempt came to
      // being blocked. Either way the row plots a real (age, window) pair below the line.
      decidingReport: suppressors[0] ?? newest,
      weatherReopened: suppressors.length > 0,
      now,
    });

    const bountyId = await ctx.db.insert('bounties', {
      requesterId: profile._id,
      waterBodyId: body._id, // the resolved survivor, not the (possibly merged) requested id
      ...(subAreaId !== undefined ? { subAreaId } : {}),
      windowHours: BOUNTY_ELIGIBILITY_WINDOW_HOURS,
      status: 'open',
      rewardPoints: DEFAULT_BOUNTY_REWARD_POINTS,
      fulfillingReportIds: [],
      createdAt: now,
      expiresAt: now + DEFAULT_BOUNTY_LIFETIME_MS,
    });

    const told = await fanOutEligibility(ctx, {
      bountyId,
      waterBodyId: body._id,
      requesterId: profile._id,
      windowHours: BOUNTY_ELIGIBILITY_WINDOW_HOURS,
      now,
    });
    // Then skaters nearby (D445), paged like the digest: everyone it reaches who wasn't told above.
    await ctx.scheduler.runAfter(0, internal.bounties.fanOutNearbyBounty, {
      bountyId,
      skip: told,
    });
    return { ok: true, bountyId };
  },
});

/**
 * Notify the eligible: authors who reported on this body within `windowHours` (decision 9). One
 * `bounty_request` per recent author, through the settle queue (A08 / D169) so a bounty canceled a
 * moment after it was posted never rings anyone; the flush re-checks that it's still open. Never the
 * requester. The GPS-skate half of eligibility (D44) lands in Phase 08. Answers who it told, the
 * requester included, so the nearby fan-out (`fanOutNearbyBounty`, D445) tells no one twice.
 */
async function fanOutEligibility(
  ctx: MutationCtx,
  args: {
    bountyId: Id<'bounties'>;
    waterBodyId: Id<'waterBodies'>;
    requesterId: Id<'profiles'>;
    windowHours: number;
    now: number;
  },
): Promise<Id<'profiles'>[]> {
  // Newest-first, so a truncation here notifies the 200 most recent reporters rather than the 200
  // longest-ago ones — a defensible product answer on its own terms, unlike the freshness gate, where
  // truncation had to be turned into a block (see `evaluateFreshness`'s `truncated`).
  const { reports: recent } = await recentReports(
    ctx,
    args.waterBodyId,
    args.now - args.windowHours * HOUR_MS,
  );
  const notified = new Set<Id<'profiles'>>([args.requesterId]); // never the requester; dedup authors
  for (const report of recent) {
    if (notified.has(report.authorId)) continue;
    notified.add(report.authorId);
    await enqueueActorNotification(ctx, {
      recipientId: report.authorId,
      actorId: args.requesterId,
      targetId: args.bountyId,
      trigger: {
        kind: 'bounty_request',
        bountyId: args.bountyId,
        waterBodyId: args.waterBodyId,
        requesterId: args.requesterId,
      },
      now: args.now,
    });
  }
  return [...notified];
}

/**
 * Profiles one page of the nearby bounty fan-out classifies. A profile with its cached drive-time
 * shapes runs to ~130 KB (dev's largest, 2026-12-15), so 50 of them stay near 6.5 MB, well inside a
 * transaction's read limit; each is read once (the enqueue is handed it).
 */
export const BOUNTY_NEARBY_PAGE_SIZE = 50;

/**
 * **A bounty reaches skaters nearby** (D445): one page of profiles, each told when the lake is within
 * their own digest drive time — from their travel base while one is in force, else home, the digest's
 * one rule (`viewerDriveTime`) — and their bounty switch is on; then the next page. `skip` is who was
 * already told (the requester and the recent reporters, whose reason is the stronger one), so no one
 * hears twice. No cap: self-continuing like the digest's fan-out, because a cap would quietly leave
 * out someone near the lake. A bounty no longer open stops it; so does a requester from the dev seed.
 */
export const fanOutNearbyBounty = internalMutation({
  args: {
    bountyId: v.id('bounties'),
    skip: v.array(v.id('profiles')),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, { bountyId, skip, cursor }) => {
    const now = Date.now();
    const bounty = await ctx.db.get(bountyId);
    if (bounty?.status !== 'open') return { stopped: 'bounty_closed' as const };
    if (await seedSideOf(ctx).isSeed(bounty.requesterId))
      return { stopped: 'seed_requester' as const };
    const body = await ctx.db.get(bounty.waterBodyId);
    if (!body || !isActive(body)) return { stopped: 'body_not_active' as const };
    // A bay's bounty is banded from the bay's drive-time coordinate, as a bay report's digest is.
    const coord =
      (bounty.subAreaId === undefined ? null : await subAreaDriveCoordFor(ctx, bounty.subAreaId)) ??
      body.centroid;
    const told = new Set<Id<'profiles'>>(skip);
    const page = await ctx.db
      .query('profiles')
      .paginate({ cursor: cursor ?? null, numItems: BOUNTY_NEARBY_PAGE_SIZE });
    let enqueued = 0;
    for (const p of page.page) {
      if (told.has(p._id) || !canReceiveNotifications(p) || !p.notificationPrefs.bountyRequest) {
        continue;
      }
      // Asked to go and report: never someone who can't post one — under 18 (D41) or barred from it.
      if (isMinor(p.dateOfBirth, now) || p.canPostReports === false) continue;
      if (!isDriveTimeBand(p.allRadiusMinutes)) continue;
      const { bands, origin } = viewerDriveTime(p, now);
      const band = bandForCoord(coord, bands, origin);
      if (band === null || !bandWithinRadius(band, p.allRadiusMinutes)) continue;
      const sent = await enqueueActorNotification(ctx, {
        recipientId: p._id,
        recipient: p,
        actorId: bounty.requesterId,
        targetId: bountyId,
        trigger: {
          kind: 'bounty_request',
          bountyId,
          waterBodyId: bounty.waterBodyId,
          requesterId: bounty.requesterId,
          near: { band, from: isTravelBaseActive(p.travelBase, now) ? 'travel' : 'home' },
        },
        now,
      });
      if (sent) enqueued++;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.bounties.fanOutNearbyBounty, {
        bountyId,
        skip,
        cursor: page.continueCursor,
      });
    }
    return {
      scanned: page.page.length,
      enqueued,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/** Cancel your own open bounty (→ `canceled`, decision 10). Only the requester; only while open. */
export const cancel = mutation({
  args: { bountyId: v.id('bounties') },
  handler: async (ctx, { bountyId }) => {
    const profile = await requireProfile(ctx);
    const bounty = await ctx.db.get(bountyId);
    if (!bounty) throw new ConvexError('Bounty not found');
    if (bounty.requesterId !== profile._id) throw new ConvexError('Only the requester can cancel');
    if (bounty.status !== 'open') throw new ConvexError('Bounty is not open');
    await ctx.db.patch(bountyId, { status: 'canceled' });
  },
});

/**
 * Whether a report can answer a bounty: **the skate it describes ended at or after the bounty opened**
 * (B03 §11, Review 3 c-td43kf). A bounty asks for fresh eyes from the moment it was posted, so the
 * clock that matters is when the author got off the ice, never when they wrote it up: a Monday
 * write-up of a Saturday skate leaves a Sunday bounty open. A skate under way when the bounty opened
 * counts, because its author was still looking at the ice afterward.
 *
 * Checked again wherever an attachment is acted on, because `reports.update` can re-date a report
 * after it attached (a D199 edit is always allowed), and a row can predate this rule.
 */
export function reportAnswersBounty(
  report: Pick<Doc<'reports'>, 'skateEndTime'>,
  bounty: Pick<Doc<'bounties'>, 'createdAt'>,
): boolean {
  return report.skateEndTime >= bounty.createdAt;
}

/**
 * How many attached reports a LIST row verifies against the rule (B03 §11). A list shows a count
 * per bounty, and a bounty's attachments are a handful; verifying each one is a report read, so the
 * list views read at most this many per bounty (`listOpen` holds up to 200 bounties). Past it, an
 * attachment is counted on the rule it already passed when it attached (`attachReportToOpenBounties`
 * checks it), which is only wrong for a report re-dated or hidden after attaching *and* beyond the
 * fifth — the detail view (`getDetail`) re-checks every one regardless.
 */
export const LIST_ANSWER_VERIFY_CAP = 5;

/**
 * The attached reports that answer `bounty` — visible, and skated after it opened
 * (`reportAnswersBounty`) — as a list row counts them: the first `verifyCap` attachments read and
 * checked, the rest trusted to the check they passed at attach time. One rule for the count on every
 * list, the same rule the detail enforces in full.
 */
async function answeringReports(
  ctx: QueryCtx,
  bounty: Doc<'bounties'>,
  verifyCap = LIST_ANSWER_VERIFY_CAP,
): Promise<{ count: number; verified: Doc<'reports'>[] }> {
  const verified: Doc<'reports'>[] = [];
  for (const reportId of bounty.fulfillingReportIds.slice(0, verifyCap)) {
    const report = await ctx.db.get(reportId);
    if (report?.moderationStatus === 'visible' && reportAnswersBounty(report, bounty)) {
      verified.push(report);
    }
  }
  const trusted = Math.max(0, bounty.fulfillingReportIds.length - verifyCap);
  return { count: verified.length + trusted, verified };
}

/**
 * Auto-attach (decision 10) — invoked from `reports.create` for each new **visible** report. Appends the
 * report to every open bounty on its body's `fulfillingReportIds` when the skate could answer it
 * (`reportAnswersBounty`; past that the bar is deliberately simple: any visible report on the body).
 * Fulfillment itself waits for the requester's helpful thumb.
 *
 * **This is also where the requester finds out** (A08 / D170). Fulfillment can't happen until the
 * requester thumbs an attached report, and until A08 nothing told them one had arrived — the loop only
 * closed if they happened to have favorited the lake. Each attach enqueues a `bounty_answered` to the
 * requester; several reports inside the settle window coalesce into one "N reports came in", and the
 * flush re-checks that the bounty is still open (if they've already ruled, there's nothing to ask).
 *
 * The *author* is not pinged — a stranger having asked is not a reason for their phone to ding — but
 * they are told on the spot: `answeredByMyReport` below backs the "at least N skaters were looking
 * forward to it" line on their own report, so nothing here is returned.
 */
export async function attachReportToOpenBounties(
  ctx: MutationCtx,
  report: Doc<'reports'>,
): Promise<void> {
  // A fake person's report from the dev seed answers no one's bounty (D287).
  if (await seedSideOf(ctx).isSeed(report.authorId)) return;
  const open = await ctx.db
    .query('bounties')
    .withIndex('by_water_body_status', (q) =>
      q.eq('waterBodyId', report.waterBodyId).eq('status', 'open'),
    )
    .collect();
  for (const bounty of open) {
    // **This is where sub-area targeting is either real or cosmetic** (A02 / D60). Fulfillment starts
    // here, not at the create gate: the requester's helpful thumb on an *attached* report is what
    // flips a bounty, so a Burlington Bay report attaching to a Malletts Bay bounty would let the
    // wrong ice satisfy the ask. A body-wide bounty still takes any report on the body — narrowing
    // that would break the ordinary case for no reason.
    // **Any member bay satisfies** (A09 / D175): a skate that crossed from Malletts into Shelburne
    // answers a bounty on either — membership carries reach — while a report from open water or a
    // third bay still does not.
    if (bounty.subAreaId !== undefined && !memberSubAreaIds(report).includes(bounty.subAreaId)) {
      continue;
    }
    if (!reportAnswersBounty(report, bounty)) continue;
    if (bounty.fulfillingReportIds.includes(report._id)) continue;
    await ctx.db.patch(bounty._id, {
      fulfillingReportIds: [...bounty.fulfillingReportIds, report._id],
    });
    await enqueueActorNotification(ctx, {
      recipientId: bounty.requesterId,
      actorId: report.authorId,
      targetId: bounty._id,
      trigger: {
        kind: 'bounty_answered',
        bountyId: bounty._id,
        waterBodyId: bounty.waterBodyId,
        reportIds: [report._id],
      },
    });
  }
}

/**
 * Fulfillment-on-helpful (decisions 10–11) — invoked from `ratings.rate` when the **requester** thumbs a
 * fulfilling report helpful. Flips the bounty to `fulfilled` and awards `rewardPoints` (as
 * `bounty_fulfilled` → `bountyPoints`) to the **report author** — no notification to them since A08 /
 * D170; see the note at the end of the body. Guarded so a bounty
 * fulfills once: no-op unless still `open`, the rater is the requester, and the report is in its
 * fulfilling set. (The rater can't be the report author — self-rating is already blocked upstream — so
 * nobody rewards themselves.)
 *
 * **Fulfillment is terminal — a later retracted thumb does NOT un-fulfill (deliberate).** If the requester
 * later flips their vote to `unhelpful`, the `helpful_thumb` *reputation* boost reverses honestly (a
 * compensating ledger row), but the bounty stays `fulfilled` and the author keeps their `bountyPoints`: a
 * report that satisfied the request WAS provided, and clawing back an earned achievement currency on a
 * requester's later whim is worse than a cosmetic status/vote mismatch (which is split across two surfaces
 * anyway — the bounty hides its thumbs once fulfilled). Reversal would also need to record *which* report
 * fulfilled the bounty; if we ever want it, add `fulfilledByReportId` and reverse only on that report.
 */
export async function fulfillBountyOnHelpful(
  ctx: MutationCtx,
  args: { bountyId: Id<'bounties'>; reportId: Id<'reports'>; raterId: Id<'profiles'> },
): Promise<void> {
  const bounty = await ctx.db.get(args.bountyId);
  if (!bounty) return;
  if (bounty.status !== 'open') return;
  if (bounty.requesterId !== args.raterId) return;
  if (!bounty.fulfillingReportIds.includes(args.reportId)) return;
  const report = await ctx.db.get(args.reportId);
  if (!report) return;
  if (!reportAnswersBounty(report, bounty)) return;

  // `fulfilledAt` is stamped alongside the status so the time-to-fulfillment histogram has an end
  // point (Phase 07-2) — `status` alone only records *that* it happened, never how long people waited,
  // which is the half that says whether DEFAULT_BOUNTY_LIFETIME_MS is anywhere near the real answer time.
  await ctx.db.patch(args.bountyId, { status: 'fulfilled', fulfilledAt: Date.now() });
  await awardPointEvent(ctx, {
    userId: report.authorId,
    reason: 'bounty_fulfilled',
    refId: args.bountyId,
    delta: bounty.rewardPoints,
  });
  await checkAndAwardBadges(ctx, report.authorId);
  // No notification to the author (A08 / D170): the requester's thumb is the thing that *made* this
  // report helpful, and they already see that thumb on the report. The one person who needed telling
  // — the requester, when the report first arrived — is told at attach time (`bounty_answered`).
}

/**
 * Expiry sweep (decision 12) — flip every `open` bounty past `expiresAt` to `expired`. Reads the
 * dedicated `by_status_expires` index so a global sweep never full-scans. Run by the `crons.ts` interval.
 *
 * Bounded per page, not per run (A01): a full page continues itself through `retentionChain.pass`,
 * at most 40 more a tick (D380), so a backlog drains in one tick rather than one page a tick. Each
 * patch moves its bounty out of the `open` prefix, so the front of the range is always the next page.
 * Reports `expired` (D376).
 */
export const expireBounties = internalMutation({
  args: {},
  handler: async (ctx) => {
    const { page, cronReport } = await runChainTick(
      ctx,
      'expire bounties',
      chainPages['expire bounties'],
    );
    return { expired: page.changed, cronReport };
  },
});

/** One page of {@link expireBounties}, as a pass's nested transaction. */
export const expireBountiesPage = internalMutation({
  args: { now: v.number() },
  handler: (ctx, { now }): Promise<ChainPageResult> => chainPages['expire bounties'](ctx, now),
});

/** The sweep's page, behind an object a test can spy on: open bounties due by `now`, expired. */
export const chainPages = {
  'expire bounties': async (ctx: MutationCtx, now: number): Promise<ChainPageResult> => {
    const due = await ctx.db
      .query('bounties')
      .withIndex('by_status_expires', (q) => q.eq('status', 'open').lte('expiresAt', now))
      .take(EXPIRE_SWEEP_CAP);
    for (const bounty of due) await ctx.db.patch(bounty._id, { status: 'expired' });
    return {
      changed: due.length,
      full: due.length >= EXPIRE_SWEEP_CAP,
      counts: { expired: due.length },
    };
  },
} satisfies { 'expire bounties': ChainPage };

// `bounties.get` — a raw `ctx.db.get` for the detail view — was removed in A06f. It had zero callers
// anywhere, including tests: `getDetail` below replaced it before either client ever shipped a bounty
// screen, and both apps have always read that. A public query returning an unenriched row is worse
// than no query, because the next detail surface would reach for the one whose name reads right.

/**
 * The enriched `/bounty/$id` detail payload (D47) in one round-trip: the requester (ringed by trust), the
 * survivor water body, and the **visible** candidate reports that have auto-attached — each with its author
 * and an `isOwn` flag so the client knows whether the requester may thumb it (self-rating can't fulfill).
 * `isRequester` gates the cancel + fulfillment affordances. Returns `null` if the bounty is gone.
 *
 * Takes a string: it reads the id in a `/bounty/$id` link, so a mistyped one is `null` and not a
 * refused call (as `waterBodies.get`).
 */
export const getDetail = query({
  args: { bountyId: v.string() },
  handler: async (ctx, args) => {
    if (await signedOut(ctx)) return null;
    const bountyId = ctx.db.normalizeId('bounties', args.bountyId);
    if (bountyId === null) return null;
    const bounty = await ctx.db.get(bountyId);
    if (!bounty) return null;
    const now = Date.now();
    const viewer = await getCurrentProfile(ctx);
    const requester = await ctx.db.get(bounty.requesterId);
    const body = await resolveSurvivor(ctx, bounty.waterBodyId);

    const fulfillingReports = [];
    const marks = marksCache();
    marks.lakes.set(bounty.waterBodyId, body);
    for (const reportId of bounty.fulfillingReportIds) {
      const report = await ctx.db.get(reportId);
      if (report?.moderationStatus !== 'visible') continue;
      // A candidate the requester can't fulfill with is not offered to them.
      if (!reportAnswersBounty(report, bounty)) continue;
      const author = publicAuthor(await ctx.db.get(report.authorId), now);
      const audience = shownAudience(report);
      const quality = shownQuality(report);
      fulfillingReports.push({
        _id: report._id,
        skateEndTime: report.skateEndTime,
        // The duration's other end, and the author's own claims (board 2.6: "Don't go · From
        // shore") — who it's for and how they saw it, never ours (D3). Absent means unstated.
        ...(report.skateStartTime !== undefined ? { skateStartTime: report.skateStartTime } : {}),
        ...(quality !== undefined ? { skateQuality: quality } : {}),
        ...(audience !== undefined ? { suitability: audience } : {}),
        // The thin-ice warning (D502) and that someone went through (D503), as on a card; absent says
        // nothing about the ice.
        ...(await rowMarks(ctx, report, marks)),
        ...(report.observedFrom !== undefined ? { observedFrom: report.observedFrom } : {}),
        author,
        authorName: author.displayName,
        authorTrustClass: author.trustClass ?? null,
        isOwn: viewer?._id === report.authorId,
      });
    }

    // The bay's name is resolved rather than denormalized onto the bounty (see the schema note): one
    // `get` on a detail read, and a rename never needs a third table in the re-stamp job.
    const subArea = bounty.subAreaId ? await ctx.db.get(bounty.subAreaId) : null;

    return {
      _id: bounty._id,
      status: bounty.status,
      rewardPoints: bounty.rewardPoints,
      createdAt: bounty.createdAt,
      expiresAt: bounty.expiresAt,
      waterBody: body && isListed(body) ? { _id: body._id, name: body.name } : null,
      subArea: subArea ? { _id: subArea._id, name: subArea.name } : null,
      requester: { userId: bounty.requesterId, ...publicAuthor(requester, now) },
      ...(await wantersFor(ctx, bounty, viewer, now)),
      isRequester: !!viewer && viewer._id === bounty.requesterId,
      fulfillingReports,
    };
  },
});

/** Open bounties read on one body when gathering who else wants the same ice. */
const WANTERS_SCAN_CAP = 50;
/** People drawn in a bounty's "who wants this" row; `wantersCount` carries the rest. */
export const WANTERS_SHOWN_CAP = 12;

/**
 * Everyone asking for the same ice as this bounty (board 2.6) — each person's ask is its own bounty
 * row, so "3 skaters want this" is the distinct requesters of the **open** bounties on the same body
 * and the same target (the same bay, or lake-wide), this bounty's requester first.
 *
 * `wantersCount` is people, all of them (within the scan cap). The drawn list is people you can see:
 * a block hides a *person* both ways (D32) and a departing account is gone from discovery (D62), so
 * those are counted but not shown — a count is not a profile, and the ask still stands.
 */
async function wantersFor(
  ctx: QueryCtx,
  bounty: Doc<'bounties'>,
  viewer: Doc<'profiles'> | null,
  now: number,
): Promise<{ wanters: (FeedAuthor & { userId: string })[]; wantersCount: number }> {
  const open = await takeCapped(
    ctx.db
      .query('bounties')
      .withIndex('by_water_body_status', (q) =>
        q.eq('waterBodyId', bounty.waterBodyId).eq('status', 'open'),
      )
      .order('desc'),
    WANTERS_SCAN_CAP,
    'bounties.getDetail(wanters)',
  );
  const ids: Id<'profiles'>[] = [bounty.requesterId];
  for (const b of open) {
    if (b.subAreaId !== bounty.subAreaId || ids.includes(b.requesterId)) continue;
    ids.push(b.requesterId);
  }
  const blocked = await loadBlockedAuthorIds(ctx, viewer?._id ?? '');
  const wanters: (FeedAuthor & { userId: string })[] = [];
  for (const id of ids) {
    if (wanters.length >= WANTERS_SHOWN_CAP) break;
    if (blocked.has(id)) continue;
    const profile = await ctx.db.get(id);
    if (!profile || profile.status === 'deleted' || isLeaving(profile)) continue;
    wanters.push({ userId: id, ...publicAuthor(profile, now) });
  }
  return { wanters, wantersCount: ids.length };
}

/** Bounties read per status by `answeredByMyReport` — "at least N" tolerates a truncated tail. */
const ANSWERED_SCAN_CAP = 100;

/**
 * How many bounties a report is attached to — the "at least N people were looking forward to this"
 * line after submit (A08 / D170). Only the report's own author gets a number: the count is a fact
 * about who asked, and a stranger reading "3 people wanted this" off someone else's report is a
 * signal nobody asked for.
 *
 * Counts **open, fulfilled and expired** bounties, not only open ones: the requester thumbing this
 * report helpful is the intended end of the D170 loop, and it flips the bounty to `fulfilled` — the
 * one moment the sentence is most true is the moment an open-only count would have made it vanish.
 * Canceled is the exception (the requester withdrew the ask). Reads the body's bounties by status
 * (bounded per status; the open set is a handful, the terminal sets grow across seasons) rather than
 * an index on `fulfillingReportIds`, which Convex can't index anyway.
 */
export const answeredByMyReport = query({
  args: { reportId: v.id('reports') },
  handler: async (ctx, { reportId }): Promise<number> => {
    const viewer = await getCurrentProfile(ctx);
    const report = await ctx.db.get(reportId);
    if (!viewer || !report || report.authorId !== viewer._id) return 0;
    let answered = 0;
    for (const status of ['open', 'fulfilled', 'expired'] as const) {
      const rows = await takeCapped(
        ctx.db
          .query('bounties')
          .withIndex('by_water_body_status', (q) =>
            q.eq('waterBodyId', report.waterBodyId).eq('status', status),
          )
          .order('desc'),
        ANSWERED_SCAN_CAP,
        `bounties.answeredByMyReport(${status})`,
      );
      answered += rows.filter(
        (b) => b.fulfillingReportIds.includes(reportId) && reportAnswersBounty(report, b),
      ).length;
    }
    return answered;
  },
});

/**
 * The open bounties on a body (for the map/detail surfaces), newest first, with the requester's name.
 *
 * With a `subAreaId` (A09, the bay view): the bounties **on that bay, plus the lake-wide ones** — a
 * lake-wide ask is satisfied by a report from this bay (D175), so it is an ask this bay's skaters can
 * answer; a bounty on a *different* bay is not, and is dropped.
 */
export const listForBody = query({
  args: { waterBodyId: v.id('waterBodies'), subAreaId: v.optional(v.id('waterBodySubAreas')) },
  handler: async (ctx, { waterBodyId, subAreaId }) => {
    if (await signedOut(ctx)) return [];
    const now = Date.now();
    const body = await resolveSurvivor(ctx, waterBodyId);
    const open = (
      await ctx.db
        .query('bounties')
        .withIndex('by_water_body_status', (q) =>
          q.eq('waterBodyId', waterBodyId).eq('status', 'open'),
        )
        .collect()
    ).filter(
      (b) => subAreaId === undefined || b.subAreaId === undefined || b.subAreaId === subAreaId,
    );
    open.sort((a, b) => b.createdAt - a.createdAt);
    return Promise.all(
      open.map(async (b) => {
        const requester = await ctx.db.get(b.requesterId);
        const subArea = b.subAreaId ? await ctx.db.get(b.subAreaId) : null;
        return {
          _id: b._id,
          ...(body ? { waterBodyName: body.name } : {}),
          ...(b.subAreaId !== undefined ? { subAreaId: b.subAreaId } : {}),
          ...(subArea ? { subAreaName: subArea.name } : {}),
          requester: publicAuthor(requester, now),
          rewardPoints: b.rewardPoints,
          // The skate-time rule the detail enforces (B03 §11), bounded per row.
          fulfillingCount: (await answeringReports(ctx, b)).count,
          createdAt: b.createdAt,
          expiresAt: b.expiresAt,
        };
      }),
    );
  },
});

/**
 * The **global / near-me / in-viewport open-bounty browse** (decision 3 clarification, 2026-07-22). This
 * deliberately sidesteps what was then the read-cap-fragile water-body viewport path: the open-bounty set is
 * small and bounded, so we scan the dedicated `by_status_expires` index (open, not-yet-expired), hydrate
 * each body + requester, then filter/sort **in JS** — no S2 read-ahead, no 4,096-reads crash surface.
 *
 * - `viewport` (web map markers / in-view list): keep only bounties whose body's bbox intersects the rect.
 * - `near` (client-supplied coord, e.g. live GPS): attach `distanceMeters` and sort ascending — safe to
 *   return the distance because the caller already knows its own location.
 * - `sortByHome` (mobile "bounties near me" tab): sort by distance to the **viewer's private home coord**,
 *   read server-side. The home coord never leaves the server (D11), and we deliberately **do not** return
 *   `distanceMeters` in this mode — exact distances to several public lakes could trilaterate the home.
 *   Falls back to newest-first when the viewer has no home set.
 * - none of the above: newest-first (`createdAt` desc).
 *
 * Bounties are not gated by trust or blocks (see `get`), so no viewer-scoped hiding. Bodies since removed
 * (unlisted) are dropped. `limit` caps the returned rows; the scan itself is capped at `OPEN_BOUNTY_SCAN_CAP`.
 */
export const listOpen = query({
  args: {
    viewport: v.optional(bbox),
    near: v.optional(latLng),
    sortByHome: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { viewport, near, sortByHome, limit }) => {
    if (await signedOut(ctx)) return [];
    const now = Date.now();
    // The coord we sort by: an explicit client coord wins; otherwise the viewer's private home (D11) when
    // they asked to sort near home. Distances are only *returned* for a client-supplied `near` (above).
    const viewer = sortByHome && !near ? await getCurrentProfile(ctx) : null;
    // The travel base while it's in force, else home (B03 §11) — the same origin drive time uses.
    const sortCoord = near ?? (viewer ? driveOrigin(viewer, now) : undefined);
    // Still-valid open bounties, soonest-expiring first, bounded read. `.gt('expiresAt', now)` drops any
    // past `expiresAt` the sweep hasn't flipped yet — a browse should never surface a dead bounty.
    const open = await ctx.db
      .query('bounties')
      .withIndex('by_status_expires', (q) => q.eq('status', 'open').gt('expiresAt', now))
      .take(OPEN_BOUNTY_SCAN_CAP + 1);
    // `+ 1` then trim: exactly-cap rows is a complete answer, not a truncated one, and a warning
    // that fires on the boundary is a warning nobody trusts (Greptile PR #27, same fix as `takeCapped`).
    if (open.length > OPEN_BOUNTY_SCAN_CAP) {
      open.length = OPEN_BOUNTY_SCAN_CAP;
      console.warn(
        `bounties.listOpen hit the ${OPEN_BOUNTY_SCAN_CAP}-row scan cap; some open bounties may be omitted.`,
      );
    }

    const rows = [];
    for (const b of open) {
      const body = await resolveSurvivor(ctx, b.waterBodyId);
      if (!body || !isActive(body)) continue; // bounty on a since-shelved or removed body — skip
      if (viewport && !bboxIntersects(body.bbox, viewport)) continue;
      const requester = await ctx.db.get(b.requesterId);
      const subArea = b.subAreaId ? await ctx.db.get(b.subAreaId) : null;
      rows.push({
        _id: b._id,
        waterBodyId: body._id,
        waterBodyName: body.name,
        ...(b.subAreaId !== undefined ? { subAreaId: b.subAreaId } : {}),
        ...(subArea ? { subAreaName: subArea.name } : {}),
        centroid: body.centroid,
        requester: publicAuthor(requester, now),
        rewardPoints: b.rewardPoints,
        // The skate-time rule the detail enforces (B03 §11), bounded per row: at most
        // `LIST_ANSWER_VERIFY_CAP` report reads each, so ≤ 1,000 across the 200-row scan.
        fulfillingCount: (await answeringReports(ctx, b)).count,
        createdAt: b.createdAt,
        expiresAt: b.expiresAt,
        ...(near ? { distanceMeters: haversineMeters(near, body.centroid) } : {}),
      });
    }

    if (sortCoord) {
      // Precompute each row's distance once (n calls), not per comparison (≈ n·log n calls), then sort on
      // the cached numbers — the comparator stays a pure subtraction.
      const distance = new Map(rows.map((r) => [r._id, haversineMeters(sortCoord, r.centroid)]));
      rows.sort((a, b) => (distance.get(a._id) ?? 0) - (distance.get(b._id) ?? 0));
    } else {
      rows.sort((a, b) => b.createdAt - a.createdAt);
    }
    const cap =
      limit !== undefined && limit > 0 ? Math.min(limit, OPEN_BOUNTY_SCAN_CAP) : rows.length;
    return rows.slice(0, cap);
  },
});

/**
 * The caller's own open-bounty cap and how much of it they've used (A02).
 *
 * Exists so the bounty form can state the rule that applies *to this person*. Both clients used to
 * hardcode `MAX_OPEN_BOUNTIES_PER_DAY` into their copy, which would have made the form promise three
 * bounties to the one user who's been limited to one — telling someone a rule that isn't theirs is
 * worse than saying nothing.
 */
export const myBountyLimit = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await getCurrentProfile(ctx);
    if (!viewer) return null;
    const now = Date.now();
    const open = await ctx.db
      .query('bounties')
      .withIndex('by_requester_status', (q) => q.eq('requesterId', viewer._id).eq('status', 'open'))
      .collect();
    const limit = effectiveBountyLimit(viewer);
    const used = open.filter((b) => now - b.createdAt < BOUNTY_DAILY_WINDOW_MS).length;
    return { limit, used, restricted: viewer.activeBountyPostLimit !== undefined };
  },
});

/** The most of the caller's own bounties `myBounties` enriches — newest first; a season is far less. */
export const MY_BOUNTIES_CAP = 100;

/**
 * The caller's own bounties across all statuses, newest first (the "my bounties" surface). Each row
 * is the bounty itself plus what the list draws (B03 §11): the lake and bay names, the answering
 * count under the skate-time rule, and who answered — the authors of the answering reports, up to
 * `LIST_ANSWER_VERIFY_CAP` people. A fulfilled bounty also carries `fulfilledBy`: the author whose
 * report the requester accepted. `answeredBy` can't say that — it's every candidate — and the bounty
 * row doesn't record the report, but the `bounty_fulfilled` point event does (its `refId` is the
 * bounty, its `userId` the author). Enriched for the newest `MY_BOUNTIES_CAP`; the requester's own
 * open-bounty limit keeps a season well under it.
 */
export const myBounties = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await getCurrentProfile(ctx);
    if (!viewer) return [];
    const now = Date.now();
    const mine = await ctx.db
      .query('bounties')
      .withIndex('by_requester_status', (q) => q.eq('requesterId', viewer._id))
      .collect();
    mine.sort((a, b) => b.createdAt - a.createdAt);
    if (mine.length > MY_BOUNTIES_CAP) {
      console.warn(
        `bounties.myBounties: ${mine.length} bounties, enriching the newest ${MY_BOUNTIES_CAP}.`,
      );
    }
    const bodies = new Map<string, Doc<'waterBodies'> | null>();
    const rows = [];
    for (const b of mine.slice(0, MY_BOUNTIES_CAP)) {
      let body = bodies.get(b.waterBodyId);
      if (body === undefined) {
        body = await resolveSurvivor(ctx, b.waterBodyId);
        bodies.set(b.waterBodyId, body);
      }
      const subArea = b.subAreaId ? await ctx.db.get(b.subAreaId) : null;
      const { count, verified } = await answeringReports(ctx, b);
      const answeredBy: FeedAuthor[] = [];
      const seen = new Set<string>();
      for (const r of verified) {
        if (seen.has(r.authorId)) continue;
        seen.add(r.authorId);
        answeredBy.push(publicAuthor(await ctx.db.get(r.authorId), now));
      }
      // One bounty's point events: a handful at most, read off the `by_ref` index.
      const award =
        b.status === 'fulfilled'
          ? await ctx.db
              .query('pointEvents')
              .withIndex('by_ref', (q) => q.eq('refId', b._id))
              .filter((q) => q.eq(q.field('reason'), 'bounty_fulfilled'))
              .first()
          : null;
      rows.push({
        ...b,
        ...(body ? { waterBodyName: body.name } : {}),
        ...(subArea ? { subAreaName: subArea.name } : {}),
        fulfillingCount: count,
        answeredBy,
        ...(award ? { fulfilledBy: publicAuthor(await ctx.db.get(award.userId), now) } : {}),
      });
    }
    return rows;
  },
});
