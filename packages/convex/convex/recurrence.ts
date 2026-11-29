/**
 * The season-rollover recurrence pass (A05c / §3.4) — once a year, plus a button.
 *
 * **Why a job rather than a query.** `hazards` never ages out, so "every hazard on this lake across
 * four winters" is a read that grows forever; the within-season half can cluster at read time precisely
 * because `listForBody` is already bounded by body and season. The asymmetry is about read bounds, and
 * it is written down in both places so nobody "unifies" them later.
 *
 * **Why July.** D63 put the season boundary at July 1 because it is the deadest point of the year in
 * the Northeast — the reset lands when nobody is looking, and so does this. The output is a
 * *pre-first-ice reading list*: an operator spends an hour in October with a queue that was computed
 * while the lakes were warm.
 *
 * Two phases, and the split is structural rather than stylistic: Convex allows **one `.paginate()` per
 * function execution**, so discovering which bodies have hazards and recomputing them cannot happen in
 * the same call. Phase one pages the corpus into `recurrenceQueue`; phase two drains it one body per
 * call, each body **completely**.
 */

import {
  type HazardShape,
  hazardFamilyFor,
  hazardFootprint,
  isPubliclyVisible,
  PATTERN_STALE,
  PATTERN_SUPPRESSED,
  polygonDistanceMeters,
  RECOMPUTED_RECORD,
  RECURRENCE_FAMILIES,
  RECURRENCE_MATCH_METERS,
  RECURRENCE_WINDOW_SEASONS,
  type Season,
  seasonOf,
  seasonStartMs,
} from '@skating/core';
import { paginationOptsValidator } from 'convex/server';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx, mutation, query } from './_generated/server';
import { insertBodyFeature } from './bodyFeatures';
import {
  beginOpening,
  countSkippedBody,
  markDiscovered,
  rollover,
  runLine,
  runMayRecompute,
  stepPassRun,
} from './corpusPasses';
import { writeAudit } from './lib/audit';
import { requireCapability } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { syncPassTask, syncPassTasks, syncPassTasksOfPattern } from './lib/corpusPass';
import { BODY_FEATURE_TYPES } from './lib/enums';
import { computeClustersForBody, MAX_BODY_CLUSTERS, windowStartMs } from './lib/recurrence';
import { literals } from './lib/validators';

/**
 * How long a queued body may sit claimed before another run may take it over.
 *
 * A single body's recompute is one transaction and therefore atomic — there is no half-done body to
 * protect. What this bounds is *overlap between runs*: the annual cron and an operator pressing
 * "recompute now" on the same lake, or a run that died between calls. A stale claim is taken over
 * rather than respected, because the alternative to a wrong retry here is a body that is never
 * recomputed at all, which is the failure this pass exists to prevent.
 */
export const RECURRENCE_LEASE_MS = 60 * 60 * 1000;

/** Hazard rows read per discovery page. Small: the phase re-schedules itself until the cursor is done. */
const DISCOVERY_PAGE = 200;

/**
 * How much of two clusters' membership must coincide for a recompute to call them the same cluster.
 *
 * **Overlap, not identity** (§3.4.3). A cluster that grew by one member is the same cluster — and if the
 * match were by identity, every new winter's sighting would mint a fresh row and silently drop the
 * suppression or the promotion a human had attached to the old one.
 *
 * ⚠ **Measured as the overlap coefficient, not Jaccard, and the plan's own sentence is why.** §3.4 says
 * *"Jaccard > 0.5"* and *"a cluster that grew by one member is the same cluster"*, and those two
 * disagree in exactly the case that matters: one member growing to two is a Jaccard of 0.5 — not
 * greater than — so the row a human had suppressed would be abandoned the first winter anyone added a
 * sighting. Two growing to four is 0.5 as well. Small clusters are the *only* clusters for years, so
 * the symmetric measure fails for the whole corpus before it ever succeeds.
 *
 * `shared / min(|old|, |new|)` says the thing the sentence meant: most of the smaller set survived. It
 * matches a cluster that grew, and a cluster that shrank because pins were hidden, and it refuses two
 * clusters that merely brush past each other. A split still only lets **one** half inherit, because a
 * claimed row is out of the running for the rest of the pass.
 */
export const CLUSTER_MATCH_MIN_OVERLAP = 0.5;

/**
 * Kick off a full run — the pass's first batch (`corpusPasses.rollover` schedules it) and idempotent:
 * a second call finds the queue already built. `runId` is the pass's run (D349): every batch of the
 * run carries it and steps it as it ends (`corpusPasses.stepPassRun`); absent on a run started by
 * hand, or one whose record failed.
 */
export const startRecurrenceRun = internalMutation({
  args: { season: v.optional(v.number()), runId: v.optional(v.id('cronRuns')) },
  handler: async (ctx, { season, runId }) => {
    const runForSeason: Season = season ?? seasonOf(Date.now());
    const more = runId !== undefined ? { runId } : {};
    // Leftovers from an abandoned run would make phase two think there is work it has already done.
    // Cleared here rather than at the end of a run, because the end of an abandoned run never comes.
    //
    // Self-continuing rather than one page: deleting up to 200 and moving on leaves the rest behind
    // forever, and "forever" accumulates a season's worth every year. A page that filled means there
    // is more, so it comes back before discovery starts.
    const stale = await ctx.db
      .query('recurrenceQueue')
      .withIndex('by_season', (q) => q.lt('runForSeason', runForSeason))
      .take(DISCOVERY_PAGE);
    for (const row of stale) await ctx.db.delete(row._id);
    if (stale.length === DISCOVERY_PAGE) {
      await ctx.scheduler.runAfter(0, internal.recurrence.startRecurrenceRun, {
        season: runForSeason,
        ...more,
      });
    } else {
      await ctx.scheduler.runAfter(0, internal.recurrence.discoverBodies, {
        runForSeason,
        ...more,
      });
    }
    await stepPassRun(ctx, runId, { closed: 1, opened: 1 });
  },
});

/**
 * Phase one: page the corpus's hazards inside the window and queue every distinct body.
 *
 * Read off `by_first_reported`, which is the index this pass justified: `by_water_body` is
 * creation-ordered and `by_water_body_status` is per body, so neither can answer "every hazard first
 * reported inside these four winters". `firstReportedAt` is the season clock nobody can move (D63),
 * which is the only clock a cross-season record may agree with.
 */
export const discoverBodies = internalMutation({
  args: {
    runForSeason: v.number(),
    cursor: v.optional(v.string()),
    runId: v.optional(v.id('cronRuns')),
  },
  handler: async (ctx, { runForSeason, cursor, runId }) => {
    const more = runId !== undefined ? { runId } : {};
    const page = await ctx.db
      .query('hazards')
      .withIndex('by_first_reported', (q) => q.gte('firstReportedAt', windowStartMs(runForSeason)))
      .paginate({ cursor: cursor ?? null, numItems: DISCOVERY_PAGE });

    const now = Date.now();
    let queued = 0;
    for (const hazard of page.page) {
      // One row per body per run, however many pages that body's hazards span. The equality read is
      // what makes the dedup cheap enough to do per hazard rather than per page.
      const existing = await ctx.db
        .query('recurrenceQueue')
        .withIndex('by_season_and_body', (q) =>
          q.eq('runForSeason', runForSeason).eq('waterBodyId', hazard.waterBodyId),
        )
        .first();
      if (existing) continue;
      await ctx.db.insert('recurrenceQueue', {
        waterBodyId: hazard.waterBodyId,
        runForSeason,
        createdAt: now,
      });
      queued++;
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.recurrence.discoverBodies, {
        runForSeason,
        cursor: page.continueCursor,
        ...more,
      });
    } else {
      // Discovery is whole: from here a drained queue means every body was computed (B01-7d).
      await markDiscovered(ctx, runForSeason, now);
      await ctx.scheduler.runAfter(0, internal.recurrence.processNextBody, {
        runForSeason,
        ...more,
      });
    }
    await stepPassRun(ctx, runId, { closed: 1, opened: 1, counts: { bodiesQueued: queued } });
  },
});

/**
 * How many times one body may be handed to a recompute before the pass steps over it.
 *
 * The backstop for a lake whose recompute cannot commit for a reason the ceiling in
 * `lib/recurrence` does not cover. Three, because the July window is a week: a genuinely poisoned body
 * is stepped over by the third day and the rest of the corpus still gets its year's recompute.
 */
export const MAX_BODY_ATTEMPTS = 3;

/**
 * Phase two, part one: **claim** the next queued body and hand it to a recompute.
 *
 * ⚠ **Claiming and computing are two transactions, and that split is the whole point of this
 * function.** They used to be one: claim, recompute, delete, schedule the next — which reads well and
 * fails terribly. A recompute that cannot commit rolls its transaction back, so the claim went with
 * it, the queue row was never deleted, and nothing downstream was scheduled. Every later run then
 * picked the same body first and died the same way: **one lake could stop the annual pass for the
 * whole corpus, permanently** (Greptile, PR #35). And because the read set that failed is a function
 * of user-created hazards and confirmations, that was reachable from ordinary use of the app.
 *
 * Split, the attempt counter commits *before* the work is attempted, so a failure is remembered rather
 * than undone. After {@link MAX_BODY_ATTEMPTS} the body is marked skipped and the queue moves on — the
 * corpus's recompute is not held hostage to one lake, and the skipped row stays as a thing an operator
 * can find, because a silently dropped body presents as "this lake has no patterns".
 */
export const processNextBody = internalMutation({
  args: { runForSeason: v.number(), runId: v.optional(v.id('cronRuns')) },
  handler: async (ctx, { runForSeason, runId }) => {
    const now = Date.now();
    const more = runId !== undefined ? { runId } : {};
    // A batch of a run whose pass has opened or ended stops here (B01-7d).
    if (!(await runMayRecompute(ctx, runForSeason))) {
      await stepPassRun(ctx, runId, { closed: 1 });
      return;
    }
    // **One row, and it is either the answer or proof there isn't one.** Both exclusions ride the
    // index (see `by_season_skipped_claimed`): skipped rows are outside the range entirely, and
    // `claimedAt` ascending puts unclaimed first, then the oldest claim. So if this row is claimed and
    // still inside its lease, every remaining row is claimed *more recently* and the queue genuinely
    // has nothing to hand out. Scanning a fixed slice and filtering afterwards is what let a prefix of
    // retained skipped rows strand everything behind it (Greptile, PR #35).
    const next = await ctx.db
      .query('recurrenceQueue')
      .withIndex('by_season_skipped_claimed', (q) =>
        q.eq('runForSeason', runForSeason).eq('skippedAt', undefined),
      )
      .first();
    if (!next) {
      // Drained: every body discovery queued has been computed or stepped over. The season's pass
      // opens next — once, in this transaction (`corpusPasses.beginOpening`, B01-7d, GR34).
      await beginOpening(ctx, runForSeason, now, runId);
      return;
    }
    if (next.claimedAt !== undefined && now - next.claimedAt <= RECURRENCE_LEASE_MS) {
      // Everything left is claimed and fresh: another chain has it, and it opens the pass when it
      // drains. Not an error; this chain stops.
      await stepPassRun(ctx, runId, { closed: 1 });
      return;
    }

    const attempts = (next.attempts ?? 0) + 1;
    if (attempts > MAX_BODY_ATTEMPTS) {
      console.error(
        `recurrence: ${next.waterBodyId} failed ${MAX_BODY_ATTEMPTS} recomputes — skipping it so the rest of the queue can drain`,
      );
      await ctx.db.patch(next._id, { skippedAt: now });
      // Counted on the pass, parked for the daily retry and named in the run's log (GR39).
      await countSkippedBody(ctx, runForSeason, next.waterBodyId, attempts - 1, now);
      await ctx.scheduler.runAfter(0, internal.recurrence.processNextBody, {
        runForSeason,
        ...more,
      });
      await stepPassRun(ctx, runId, {
        closed: 1,
        opened: 1,
        counts: { bodiesSkipped: 1 },
        lines: [
          runLine(
            'fail',
            `Stepped over body ${next.waterBodyId} after ${MAX_BODY_ATTEMPTS} failed recomputes`,
            now,
          ),
        ],
      });
      return;
    }

    // Committed before the work is attempted. If the recompute below dies, this is what remembers.
    await ctx.db.patch(next._id, { claimedAt: now, attempts });
    await ctx.scheduler.runAfter(0, internal.recurrence.recomputeQueuedBody, {
      queueId: next._id,
      runForSeason,
      ...more,
    });
    await stepPassRun(ctx, runId, { closed: 1, opened: 1 });
  },
});

/**
 * Phase two, part two: recompute the claimed body, drop its queue row, and continue the chain.
 *
 * **One body per call, and the body itself is processed completely.** The pass's job is completeness,
 * and this is still the transaction boundary — a body is either fully recomputed or not at all, with
 * no half-computed lake to reason about. What changed is only that a failure here can no longer erase
 * the record that it was attempted.
 */
export const recomputeQueuedBody = internalMutation({
  args: {
    queueId: v.id('recurrenceQueue'),
    runForSeason: v.number(),
    runId: v.optional(v.id('cronRuns')),
  },
  handler: async (ctx, { queueId, runForSeason, runId }) => {
    const more = runId !== undefined ? { runId } : {};
    const queued = await ctx.db.get(queueId);
    // Gone already — another run took it, or the queue was cleared. Continue rather than stop: the
    // chain is the only thing driving the drain.
    if (!queued) {
      await ctx.scheduler.runAfter(0, internal.recurrence.processNextBody, {
        runForSeason,
        ...more,
      });
      await stepPassRun(ctx, runId, { closed: 1, opened: 1 });
      return;
    }

    // Claimed before the season's pass opened or ended (D328): the recompute is no longer this
    // run's to make — a late one would restamp the newer season's patterns.
    if (!(await runMayRecompute(ctx, runForSeason))) {
      await stepPassRun(ctx, runId, { closed: 1 });
      return;
    }
    const body = await ctx.db.get(queued.waterBodyId);
    if (body) await recomputeBody(ctx, body, runForSeason, Date.now());
    // Deleted whether or not the body still exists: a queue row for a body that has been removed is
    // work that can never complete, and leaving it would stall every later run on the same season.
    await ctx.db.delete(queueId);

    await ctx.scheduler.runAfter(0, internal.recurrence.processNextBody, { runForSeason, ...more });
    await stepPassRun(ctx, runId, {
      closed: 1,
      opened: 1,
      counts: { bodiesRecomputed: body ? 1 : 0 },
    });
  },
});

/**
 * Recompute one body's stored recurrence — **diffing, never replacing** (§3.4.3).
 *
 * Delete-and-reinsert would be simpler and would throw away every human decision attached to these
 * rows: a suppression is a moderator saying *this is not a pattern*, and a promotion is one saying
 * *this is, and here is the feature*. Both have to survive a job that runs while nobody is watching.
 *
 * So new clusters are matched to existing rows on **member overlap**, and an old row that matches
 * nothing is deleted *unless* a human touched it, in which case it is kept and marked stale — visible
 * to an operator as "this no longer matches anything we can see" rather than vanishing.
 */
export async function recomputeBody(
  ctx: MutationCtx,
  body: Doc<'waterBodies'>,
  runForSeason: Season,
  now: number,
): Promise<void> {
  const computed = await computeClustersForBody(ctx, body, runForSeason);
  // Bounded like everything else this transaction touches. Clusters are a small fraction of a body's
  // hazards — realistically tens — so this ceiling is unreachable in practice; it is here because
  // "unreachable in practice" is what the per-body hazard read was too, right up until it wasn't.
  const existing = await ctx.db
    .query('hazardRecurrence')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', body._id))
    .take(MAX_BODY_CLUSTERS);

  const claimed = new Set<string>();
  for (const cluster of computed) {
    const match = bestMatch(cluster.memberHazardIds, existing, claimed);
    const publiclyVisible = isPublic(cluster, match);
    const row = {
      waterBodyId: body._id,
      ...cluster,
      publiclyVisible,
      computedAt: now,
      computedForSeason: runForSeason,
      // A recompute that found this cluster again clears any stale mark: whatever made it unmatchable
      // last time is over, and leaving the mark would tell an operator the row is dead when it isn't.
      staleSince: undefined,
    };
    if (match) {
      claimed.add(match._id);
      await ctx.db.patch(match._id, row);
    } else {
      await ctx.db.insert('hazardRecurrence', row);
    }
  }

  const deleted: Id<'hazardRecurrence'>[] = [];
  for (const old of existing) {
    if (claimed.has(old._id)) continue;
    const humanTouched = old.suppressedAt !== undefined || old.promotedToFeatureId !== undefined;
    if (!humanTouched) {
      await ctx.db.delete(old._id);
      deleted.push(old._id);
      continue;
    }
    // Kept, and said so. A cluster somebody suppressed or promoted that no longer matches anything is
    // a fact an operator should be able to see — the hazards behind it may have been hidden, merged or
    // voted bogus since — and deleting it would drop the decision along with the reason for it.
    await ctx.db.patch(old._id, {
      staleSince: old.staleSince ?? now,
      publiclyVisible: false,
      computedForSeason: runForSeason,
      computedAt: now,
    });
  }
  // A pattern this recompute dropped was perhaps a task of the current pass: it leaves `gone`, the
  // pass's total falling (B01-7d, GR35). A row kept or matched keeps its decisions, and its task.
  await syncPassTasks(ctx, 'pattern', deleted, { now });
}

/**
 * The existing row a computed cluster continues, or `null` for a genuinely new one.
 *
 * Highest overlap wins, and a row already claimed by another cluster is out of the running — a split
 * (one cluster becoming two as the tolerance finds a gap) must not have both halves inherit the same
 * suppression.
 */
function bestMatch(
  memberIds: readonly Id<'hazards'>[],
  existing: readonly Doc<'hazardRecurrence'>[],
  claimed: ReadonlySet<string>,
): Doc<'hazardRecurrence'> | null {
  const fresh = new Set<string>(memberIds);
  let best: { row: Doc<'hazardRecurrence'>; score: number } | null = null;
  for (const row of existing) {
    if (claimed.has(row._id)) continue;
    const prior = new Set<string>(row.memberHazardIds);
    let shared = 0;
    for (const id of fresh) if (prior.has(id)) shared += 1;
    const smaller = Math.min(fresh.size, prior.size);
    const overlap = smaller === 0 ? 0 : shared / smaller;
    if (overlap <= CLUSTER_MATCH_MIN_OVERLAP) continue;
    if (best === null || overlap > best.score) best = { row, score: overlap };
  }
  return best?.row ?? null;
}

/**
 * Whether a recomputed cluster may be seen by a skater — carrying the human decisions across.
 *
 * `isPubliclyVisible` lives in core and is where the bar is written; this is the shell that hands it
 * the suppression and promotion state the *existing* row is holding, since a recompute must not
 * un-suppress a cluster by forgetting it was suppressed.
 */
function isPublic(
  cluster: { family: Doc<'hazardRecurrence'>['family']; seasonsObserved: readonly Season[] },
  existing: Doc<'hazardRecurrence'> | null,
): boolean {
  return isPubliclyVisible({
    family: cluster.family,
    seasonsObserved: cluster.seasonsObserved,
    ...(existing?.suppressedAt !== undefined ? { suppressedAt: existing.suppressedAt } : {}),
    ...(existing?.promotedToFeatureId !== undefined
      ? { promotedToFeatureId: existing.promotedToFeatureId }
      : {}),
  });
}

/**
 * The July cron's entry point: a daily tick, its gate the season's pass row (B01-7d, GR33 —
 * `corpusPasses.rollover`).
 *
 * `crons.cron` would say "once in July" in one expression, and the repo has never used one — every
 * job is an interval or a fixed daily time. A daily tick with a window check keeps the registry
 * uniform and, more usefully, makes the rollover *retryable*: a run that stops on July 2 is resumed
 * on July 3, where a once-a-year expression would wait a year.
 *
 * **The gate reads the pass row, never a computed row.** It used to read any `hazardRecurrence` row
 * stamped with the season as "already run" — and a body merge (`enqueueBody`) or a *Recompute*
 * press (`recomputeForBody`) stamps one, so a merge on 2 July before the first tick made every tick
 * of the window a no-op and the pass waited a year (the register's bug). Those stamps are untouched
 * (`listQueue` still reads them) and no longer gate anything. Outside 1–7 July UTC a tick reads
 * nothing at all.
 *
 * Quiet on the strip (no report): the run is its own `cronRuns` row (D349), which a mutation tick
 * can't merge into. A run whose record failed reports the start as the tick's run instead.
 */
export const maybeRunRollover = internalMutation({
  args: {},
  handler: async (ctx) => {
    const { action, unrecorded } = await rollover(ctx, Date.now(), { trigger: 'cron' });
    if (!unrecorded) return null;
    return {
      cronReport: {
        worked: true,
        detail:
          action === 'begin'
            ? 'Started the Pre-Season Pass run; its record could not be opened'
            : 'Resumed the Pre-Season Pass run; its record could not be opened',
      },
    };
  },
});

/**
 * Queue one body for recompute — the "recompute now" button, and the hook a body merge fires.
 *
 * A D36 body merge reassigns hazards to the survivor (`waterBodies.ts`), so **both** bodies need
 * recomputing: the survivor because it just gained a winter's worth of sightings, and the loser because
 * last year's clusters would otherwise sit on a tombstoned lake, ranked in a queue, linking nowhere.
 */
export const enqueueBody = internalMutation({
  args: { waterBodyId: v.id('waterBodies'), season: v.optional(v.number()) },
  handler: async (ctx, { waterBodyId, season }) => {
    const runForSeason: Season = season ?? seasonOf(Date.now());
    const body = await ctx.db.get(waterBodyId);
    if (!body) return;
    await recomputeBody(ctx, body, runForSeason, Date.now());
  },
});

/** Re-exported for the tests, which assert the window bound rather than recomputing it. */
export { RECURRENCE_WINDOW_SEASONS };

/**
 * The most of a body's active pins created this season that `listForBody` reads to decide which
 * advisories yield. Past it, every advisory stands down (B01-3n): none is claimed clear of a pin the
 * read didn't see.
 */
export const LIVE_SIGHTINGS_READ = 500;

/**
 * What a skater may see about a lake's history (D78) — **nothing at all until the flag flips.**
 *
 * The bar is applied at the index rather than after the read, which is the difference between
 * "admin-only" and "admin-only unless you open the network tab". A thin pattern is not filtered out of
 * a payload that carried it; it never leaves the server.
 *
 * Everything returned here is history with a denominator attached. It never enters the on-ice payload,
 * never feeds `displayScore`, and never touches trust, points or the bounty gate — see the module
 * docstring on `hazardAdvisory` in core for the copy discipline that goes with it.
 */
export const listForBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    const body = await resolveSurvivor(ctx, waterBodyId);
    if (!body) return [];
    // Highest priority first from the index, so the cap keeps the top patterns (B01-3d).
    const rows = await ctx.db
      .query('hazardRecurrence')
      .withIndex('by_water_body_public_priority', (q) =>
        q.eq('waterBodyId', body._id).eq('publiclyVisible', true),
      )
      .order('desc')
      .take(MAX_BODY_CLUSTERS);
    // Nothing to yield *to*, so nothing to read this lake's hazards for. While the master switch is
    // off that is every single call, and a full active-hazard collect on every drawer open, on both
    // clients, for a query that returns `[]` by construction is the kind of cost that never announces
    // itself. The bar is applied at the index above, so an empty result here is the normal answer.
    if (rows.length === 0) return [];

    // **Live information wins** (§9.3). A pin reported this season inside a cluster's footprint has a
    // date, a reporter and a confirm loop, and is better than history in every respect — so the
    // advisory for that cluster stands down rather than competing with it.
    //
    // **Bounded** (B01-3n): the body's active pins, newest first, read only back to the season's
    // start and at most `LIVE_SIGHTINGS_READ` (one more only to know). A pin's record is written at
    // or after its first report (its writers clamp `firstReportedAt` to the insert), so every pin
    // first reported this season was created since the season began: the walk stops at the first
    // one created before it, having seen them all. Archived pins never count toward the bound.
    // Past it, an unread pin could sit inside any pattern's footprint, and an advisory returned would
    // claim "no live pin here" from a partial read — so every advisory stands down, the yield rule's
    // conservative answer. The pins themselves never come from this read: each app draws them from
    // its own.
    const thisSeason = seasonOf(Date.now());
    const seasonStart = seasonStartMs(thisSeason);
    const live: Doc<'hazards'>[] = [];
    let read = 0;
    for await (const h of ctx.db
      .query('hazards')
      .withIndex('by_water_body_status', (q) =>
        q.eq('waterBodyId', body._id).eq('status', 'active'),
      )
      .order('desc')) {
      if (h._creationTime < seasonStart) break;
      if (++read > LIVE_SIGHTINGS_READ) return [];
      if (
        h.moderationStatus === 'visible' &&
        h.mergedIntoHazardId === undefined &&
        seasonOf(h.firstReportedAt) === thisSeason
      ) {
        live.push(h);
      }
    }

    return rows
      .filter((row) => !hasLiveSighting(row, live))
      .sort((a, b) => b.priority - a.priority);
  },
});

/**
 * Has this winter already put a pin on the ice a pattern is about? (§9.3)
 *
 * **Geometry, not membership, and the difference is the whole rule.** `memberHazardIds` is frozen at
 * the rollover, and the rollover runs in the first week of July — when the season it is computing for
 * is days old and holds no hazards at all. So a ridge pinned in January is *never* a member of the
 * cluster that describes it, and a membership test would leave the advisory talking over a live pin
 * for the entire winter, which is exactly the season it was supposed to stand down in. §9.3's own
 * words are *"inside the cluster footprint"*; this is that sentence.
 *
 * Same family and within `RECURRENCE_MATCH_METERS` — the tolerance the cluster was built at, so a pin
 * that would have joined this cluster in July is the pin that silences it in January. Erring wide is
 * the safe direction here: yielding too readily costs a history panel, and yielding too rarely puts a
 * statement about past winters beside a report of the ice right now.
 */
function hasLiveSighting(row: Doc<'hazardRecurrence'>, live: readonly Doc<'hazards'>[]): boolean {
  const footprint = footprintOrNull({
    geometryKind: row.geometryKind,
    geometry: row.geometry as HazardShape['geometry'],
    ...(row.radiusMeters !== undefined ? { radiusMeters: row.radiusMeters } : {}),
    ...(row.bufferMeters !== undefined ? { bufferMeters: row.bufferMeters } : {}),
  });
  // A row whose stored shape will not build is one nobody can measure against. Yielding is the
  // conservative answer: it withholds a claim about past winters rather than making one beside a pin
  // it could not compare itself to.
  if (footprint === null) return true;

  for (const hazard of live) {
    if (hazardFamilyFor(hazard.type) !== row.family) continue;
    const other = footprintOrNull({
      geometryKind: hazard.geometryKind,
      geometry: hazard.geometry as HazardShape['geometry'],
      ...(hazard.radiusMeters !== undefined ? { radiusMeters: hazard.radiusMeters } : {}),
      ...(hazard.bufferMeters !== undefined ? { bufferMeters: hazard.bufferMeters } : {}),
      // The clip is what render and proximity measure, so it is what "inside the footprint" means.
      ...(hazard.clippedFootprint !== undefined
        ? { clippedFootprint: hazard.clippedFootprint as HazardShape['geometry'] }
        : {}),
    });
    if (other === null) continue;
    if (polygonDistanceMeters(footprint, other) <= RECURRENCE_MATCH_METERS) return true;
  }
  return false;
}

/** `hazardFootprint` with the same swallow-and-degrade posture the render and proximity paths take. */
function footprintOrNull(shape: HazardShape & { clippedFootprint?: HazardShape['geometry'] }) {
  try {
    const clipped = shape.clippedFootprint;
    if (clipped && (clipped.type === 'Polygon' || clipped.type === 'MultiPolygon')) return clipped;
    return hazardFootprint(shape);
  } catch {
    return null;
  }
}

/** Everything about one lake's clusters, for the operator card — thin patterns included. */
export const listForBodyAdmin = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    await requireCapability(ctx, 'body.read');
    const body = await resolveSurvivor(ctx, waterBodyId);
    if (!body) return [];
    // Read in the order it presents — highest priority first — so a body past the bound keeps its top
    // patterns rather than the first ones stored, then sorted (equal priorities keep the index's order).
    const rows = await ctx.db
      .query('hazardRecurrence')
      .withIndex('by_water_body_priority', (q) => q.eq('waterBodyId', body._id))
      .order('desc')
      .take(MAX_BODY_CLUSTERS);
    return rows.sort((a, b) => b.priority - a.priority);
  },
});

/** A pattern still waiting: neither suppressed nor promoted to a known feature. */
export function isWaitingPattern(
  c: Pick<Doc<'hazardRecurrence'>, 'suppressedAt' | 'promotedToFeatureId'>,
): boolean {
  return c.suppressedAt === undefined && c.promotedToFeatureId === undefined;
}

/**
 * **How many patterns wait on a body, and where** (B01-3d, BS19; B01-7d, GR49) — the Hazards tab's two
 * lines: `inPass`, the body's patterns in this season's Pre-Season Pass (its open `pattern` tasks,
 * `by_body_kind_status`), and `waiting`, the rest still waiting by the rule the tab counts
 * (`isWaitingPattern`) — a pattern a body recomputed after the July run holds joins no pass (fork 8),
 * and waits for next July's. Each read one past {@link MAX_BODY_CLUSTERS}: `capped` when either
 * stopped there, and the counts are then floors. `listForBodyAdmin` stops at the same bound and cannot
 * say so; this is the figure to draw.
 */
export const waitingCountForBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (
    ctx,
    { waterBodyId },
  ): Promise<{ inPass: number; waiting: number; capped: boolean }> => {
    await requireCapability(ctx, 'body.read');
    const body = await resolveSurvivor(ctx, waterBodyId);
    if (!body) return { inPass: 0, waiting: 0, capped: false };
    const rows = await ctx.db
      .query('hazardRecurrence')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', body._id))
      .take(MAX_BODY_CLUSTERS + 1);
    const tasks = await ctx.db
      .query('corpusTasks')
      .withIndex('by_body_kind_status', (q) =>
        q.eq('waterBodyId', body._id).eq('kind', 'pattern').eq('status', 'open'),
      )
      .take(MAX_BODY_CLUSTERS + 1);
    const inPass = new Set(tasks.slice(0, MAX_BODY_CLUSTERS).map((t) => t.subjectId));
    return {
      inPass: inPass.size,
      waiting: rows
        .slice(0, MAX_BODY_CLUSTERS)
        .filter((row) => isWaitingPattern(row) && !inPass.has(row._id)).length,
      capped: rows.length > MAX_BODY_CLUSTERS || tasks.length > MAX_BODY_CLUSTERS,
    };
  },
});

/**
 * The cross-lake pre-first-ice queue (§7.2) — every cluster, ranked, paginated.
 *
 * **Bounded by construction.** It reads the precomputed table off
 * `by_computed_season_and_priority` and never touches `hazards` or `waterBodies` in bulk, which is the
 * Phase 07-2 rule. This is where an operator spends an hour in October and covers the whole corpus,
 * which is the difference between the feature existing and the feature working.
 *
 * ⚠ **Genuinely paginated, not capped, and the distinction is one this repo has already paid for.**
 * The filters below — family, minimum seasons, promoted, suppressed — cannot be expressed on the
 * index, so they run per page. A single `.take(n)` followed by those filters would be the §16.3
 * finding wearing a different hat: on a corpus whose top-ranked clusters are mostly promoted, the cap
 * fills with rows the operator asked not to see and the queue reads *empty* while unpromoted patterns
 * sit just below it. Paginating instead makes "the next page" mean the next page of **matches**, with
 * every read still bounded to one page of the index — `listFeed`'s note on the same shape applies:
 * a page filtered down to nothing is how a filtered scroll makes progress, and `usePaginatedQuery`
 * keeps going rather than treating it as the end.
 */
export const listQueue = query({
  args: {
    paginationOpts: paginationOptsValidator,
    season: v.optional(v.number()),
    family: v.optional(literals(RECURRENCE_FAMILIES)),
    minSeasons: v.optional(v.number()),
    includePromoted: v.optional(v.boolean()),
    includeSuppressed: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    await requireCapability(ctx, 'corpus.read');
    const season = args.season ?? seasonOf(Date.now());
    // Descending on `priority`, which the index carries — so the ranking *is* the read order and a
    // page is the top of what is left rather than an arbitrary slice.
    const result = await ctx.db
      .query('hazardRecurrence')
      .withIndex('by_computed_season_and_priority', (q) => q.eq('computedForSeason', season))
      .order('desc')
      .paginate(args.paginationOpts);

    const filtered = result.page.filter((row) => {
      if (args.family !== undefined && row.family !== args.family) return false;
      if (args.minSeasons !== undefined && row.seasonsObserved.length < args.minSeasons)
        return false;
      if (!args.includePromoted && row.promotedToFeatureId !== undefined) return false;
      if (!args.includeSuppressed && row.suppressedAt !== undefined) return false;
      return true;
    });

    // One body read per distinct lake, cached: a queue is many clusters over few lakes, so this must
    // not be a read per row.
    const names = new Map<string, string>();
    const page = await Promise.all(
      filtered.map(async (row) => {
        if (!names.has(row.waterBodyId)) {
          const body = await ctx.db.get(row.waterBodyId);
          names.set(row.waterBodyId, body?.name ?? 'Unknown water body');
        }
        return { ...row, waterBodyName: names.get(row.waterBodyId) as string };
      }),
    );
    return { ...result, page };
  },
});

/**
 * Suppress a cluster: it stops being suggested and stops being publicly advisable, permanently, across
 * recomputes (§7.3).
 *
 * For three pins in one cove across three winters that are three people misreading the same shadow.
 * **Reversible, never a delete** — the same posture every destructive-looking path in this app takes
 * (D15 hazard archive, D36 merge tombstone, D53 demote), and a required reason for the same
 * accountability every other moderation action carries.
 */
export const suppress = mutation({
  args: { recurrenceId: v.id('hazardRecurrence'), reason: v.string() },
  handler: async (ctx, { recurrenceId, reason }) => {
    const actor = await requireCapability(ctx, 'corpus.preIce');
    await suppressImpl(ctx, actor, { recurrenceId, reason });
  },
});

/** What a suppression or its lifting replaced, recorded as `prev` so the undo can tell (D226). */
function suppressionPrev(row: Doc<'hazardRecurrence'>) {
  return {
    suppressedAt: row.suppressedAt ?? null,
    suppressedByUserId: row.suppressedByUserId ?? null,
    suppressReason: row.suppressReason ?? null,
  };
}

/** `suppress`'s body — also what undoing an unsuppress runs (D226). */
export async function suppressImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { recurrenceId, reason }: { recurrenceId: Id<'hazardRecurrence'>; reason: string },
): Promise<void> {
  if (reason.trim().length === 0) throw new ConvexError('A reason is required');
  const row = await ctx.db.get(recurrenceId);
  if (!row) throw new ConvexError('Recurrence not found');
  await ctx.db.patch(recurrenceId, {
    suppressedAt: Date.now(),
    suppressedByUserId: actor._id,
    suppressReason: reason.trim(),
    publiclyVisible: false,
  });
  const actionId = await audit(ctx, actor._id, 'suppress_recurrence', recurrenceId, reason.trim(), {
    waterBodyId: row.waterBodyId,
    prev: suppressionPrev(row),
  });
  // Its task in the current pass is decided with this row (B01-7d, GR35, GR36).
  await syncPassTask(ctx, 'pattern', recurrenceId, { actionId, actorId: actor._id });
}

/** Undo a suppression. The cluster returns to the queue and regains the public bar on the next pass. */
export const unsuppress = mutation({
  args: { recurrenceId: v.id('hazardRecurrence'), reason: v.string() },
  handler: async (ctx, { recurrenceId, reason }) => {
    const actor = await requireCapability(ctx, 'corpus.preIce');
    await unsuppressImpl(ctx, actor, { recurrenceId, reason });
  },
});

/** `unsuppress`'s body — also what undoing a suppression runs (D226). */
export async function unsuppressImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { recurrenceId, reason }: { recurrenceId: Id<'hazardRecurrence'>; reason: string },
): Promise<void> {
  if (reason.trim().length === 0) throw new ConvexError('A reason is required');
  const row = await ctx.db.get(recurrenceId);
  if (!row) throw new ConvexError('Recurrence not found');
  await ctx.db.patch(recurrenceId, {
    suppressedAt: undefined,
    suppressedByUserId: undefined,
    suppressReason: undefined,
    // Recomputed here rather than left to the next rollover: an operator who un-suppresses expects
    // the cluster to behave normally now, not next July.
    publiclyVisible: isPubliclyVisible({
      family: row.family,
      seasonsObserved: row.seasonsObserved,
      ...(row.promotedToFeatureId !== undefined
        ? { promotedToFeatureId: row.promotedToFeatureId }
        : {}),
    }),
  });
  await audit(ctx, actor._id, 'unsuppress_recurrence', recurrenceId, reason.trim(), {
    waterBodyId: row.waterBodyId,
    prev: suppressionPrev(row),
  });
  // Its task in the current pass is open again, and the pass with it (B01-7d, GR35: fork 13).
  await syncPassTask(ctx, 'pattern', recurrenceId);
}

/**
 * Graduate a whole cluster into a permanent body feature (§8.2).
 *
 * The difference from `bodyFeatures.promote` is the claim being made. That one promotes **one
 * sighting** somebody judged permanent; this one promotes **a pattern across winters**, and the
 * evidence is the reason it can be trusted.
 *
 * Three things it does *not* do, each deliberate:
 *
 * - **It does not hide the hazards.** `promotedToFeatureId` is a backlink on every member and nothing
 *   more (the D53 amendment). Skaters go on filing sightings here, those sightings go on counting, and
 *   the denominator goes on meaning something after the promotion.
 * - **It does not remove the cluster.** The row keeps accumulating members; it just leaves the
 *   suggestion queue, because there is nothing left to decide.
 * - **It does not synthesise a shape.** The feature takes the medoid's own geometry, so a promoted
 *   ridge is a ridge somebody actually drew rather than an average that could bend through ice nobody
 *   ever marked.
 */
export const promoteFromRecurrence = mutation({
  args: {
    recurrenceId: v.id('hazardRecurrence'),
    type: literals(BODY_FEATURE_TYPES),
    note: v.optional(v.string()),
    reason: v.string(),
  },
  handler: async (ctx, { recurrenceId, type, note, reason }) => {
    const actor = await requireCapability(ctx, 'corpus.preIce');
    const { featureId } = await promoteFromRecurrenceImpl(ctx, actor, {
      recurrenceId,
      type,
      ...(note !== undefined ? { note } : {}),
      reason,
    });
    return featureId;
  },
});

/**
 * `promoteFromRecurrence`'s body (B01-7d, GR45: extracted for the Recurrence lane's *Promote*): the
 * feature from the medoid's own shape, a backlink on every member, the row's promotion, its audit row
 * — then the pattern's task and the tasks of the pins it holds decided with that row (GR37), so the
 * promotion's undo reopens them all. Refuses a pattern already promoted, suppressed (the old editor
 * once promoted one: the interrogation's item 13) or stale, each before any write.
 */
export async function promoteFromRecurrenceImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    recurrenceId,
    type,
    note,
    reason,
  }: {
    recurrenceId: Id<'hazardRecurrence'>;
    type: Doc<'bodyFeatures'>['type'];
    note?: string;
    reason: string;
  },
): Promise<{ featureId: Id<'bodyFeatures'>; actionId: Id<'moderationActions'> }> {
  if (reason.trim().length === 0) throw new ConvexError('A reason is required');
  const row = await ctx.db.get(recurrenceId);
  if (!row) throw new ConvexError('Recurrence not found');
  if (row.promotedToFeatureId !== undefined) {
    throw new ConvexError('This pattern has already been promoted');
  }
  if (row.suppressedAt !== undefined) throw new ConvexError(PATTERN_SUPPRESSED);
  if (row.staleSince !== undefined) throw new ConvexError(PATTERN_STALE);

  const featureId = await insertBodyFeature(ctx, {
    waterBodyId: row.waterBodyId,
    type,
    geometryKind: row.geometryKind,
    geometry: row.geometry,
    ...(row.radiusMeters !== undefined ? { radiusMeters: row.radiusMeters } : {}),
    ...(row.bufferMeters !== undefined ? { bufferMeters: row.bufferMeters } : {}),
    ...(note !== undefined ? { note } : {}),
    addedByUserId: actor._id,
    // The medoid, so `demote` has a source hazard and it is the pin whose shape the feature carries.
    promotedFromHazardId: row.representativeHazardId,
  });

  // A backlink on every member, hiding nothing (D53 amendment). What it buys is provenance: opening
  // any of these pins says the spot is also marked as a known feature, so the sighting and the
  // standing statement read as one story rather than two warnings about the same ice.
  for (const memberId of row.memberHazardIds) {
    const member = await ctx.db.get(memberId);
    if (!member || member.promotedToFeatureId !== undefined) continue;
    await ctx.db.patch(memberId, { promotedToFeatureId: featureId });
  }
  await ctx.db.patch(recurrenceId, { promotedToFeatureId: featureId, publiclyVisible: false });
  const actionId = await audit(ctx, actor._id, 'promote_recurrence', featureId, reason.trim(), {
    recurrenceId,
    seasonsObserved: row.seasonsObserved.length,
    windowSeasons: row.windowSeasons,
  });
  // The pattern's task, and its pins' (GR37), decided with this row.
  await syncPassTasksOfPattern(ctx, row, { actionId, actorId: actor._id });
  return { featureId, actionId };
}

/**
 * Recompute one lake now (§3.4) — the button beside the card's provenance line.
 *
 * An operator who has just merged two lakes or hidden three bogus pins should not wait a year to see
 * what that did, and a stale answer that looks live is the failure mode of every precomputed surface.
 * Safe to press repeatedly because the pass is idempotent, which is a test.
 */
export const recomputeForBody = mutation({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }) => {
    const actor = await requireCapability(ctx, 'corpus.preIce');
    const body = await resolveSurvivor(ctx, waterBodyId);
    if (!body) throw new ConvexError('Water body not found');
    const now = Date.now();
    await recomputeBody(ctx, body, seasonOf(now), now);
    // Audited (B01-7d, GR45): who pressed it and when. No undo — a recompute rereads the record, and
    // pressing it again reads it again.
    await writeAudit(ctx, {
      actorId: actor._id,
      action: 'recompute_recurrence',
      targetType: 'waterbody',
      targetId: body._id,
      reason: RECOMPUTED_RECORD,
      metadata: { waterBodyId: body._id, season: seasonOf(now) },
      createdAt: now,
    });
  },
});

async function audit(
  ctx: MutationCtx,
  actorId: Id<'profiles'>,
  action: 'suppress_recurrence' | 'unsuppress_recurrence' | 'promote_recurrence',
  targetId: string,
  reason: string,
  metadata: Record<string, unknown>,
): Promise<Id<'moderationActions'>> {
  return writeAudit(ctx, {
    actorId,
    action,
    // A recurrence row is a statement *about* a body feature's justification, so the audit targets the
    // `bodyFeature` on promotion and the cluster itself on suppression — each pointing at the thing a
    // moderator would go and look at.
    targetType: action === 'promote_recurrence' ? 'bodyFeature' : 'hazardRecurrence',
    targetId,
    reason,
    metadata,
    createdAt: Date.now(),
  });
}
