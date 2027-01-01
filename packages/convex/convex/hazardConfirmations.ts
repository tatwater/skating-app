/**
 * Hazard confirmations — the three-tier "is it still there?" vote (D52/D54, Phase 09a).
 *
 * This is where the lifecycle actually turns, and the asymmetry baked into it is the whole point:
 *
 *   still_there    → resets the decay clock, counts toward confirmation (1 → promotes to a real alert)
 *   healing_unsafe → resets the clock too, annotates the pin and KEEPS it up, counts toward nothing
 *   fully_healed   → moves toward removal (2 → archives, never deletes), and leaves the clock alone
 *   never_existed  → the same (D65)
 *
 * Confirming is *harder* to use destructively than constructively on purpose. A wrong "still here"
 * costs someone a detour; a wrong "all clear" can kill someone (D3). The author seeing it again
 * restarts the clock but counts toward neither threshold, so one person can't both plant a pin and promote it
 * into a warning for everyone else on that ice (D54).
 *
 * All the actual state math lives in `@skating/core`'s `deriveHazardLifecycle`, property-tested there —
 * this module upserts the skater's one vote row and asks core to recompute the hazard from the full
 * vote set. It is the persistence and gating shell around that.
 */

import {
  CROSSING_NO_ANSWER_WORDS,
  DEFAULT_REMOVAL_THRESHOLD,
  deriveHazardLifecycle,
  HAZARD_CORROBORATION_MIN_CONFIRMS,
  type HazardVoteRecord,
  hazardLifecyclePhase,
  isMinor,
  isPassageMarker,
  normalizeSightings,
  REPORT_MAX_CHIPS_PER_FIELD,
  SIGHTINGS,
  saysStillPresent,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type MutationCtx, mutation, query } from './_generated/server';
import { clusterScopeFor, loadVisibleHazard, poolConsensus } from './hazards';
import { getCurrentProfile, hasCapability, requireContributor } from './lib/auth';
import { fileOrBumpAutoFlag } from './lib/autoFlag';
import { recomputeBodySummary } from './lib/bodySummary';
import { ridgeGone } from './lib/crossingTies';
import { HAZARD_CONFIRM_VERDICTS, HAZARD_CONFIRM_VIA } from './lib/enums';
import {
  answerKeys,
  hazardVotes,
  lastSawIt,
  REPORT_ANSWERS_READ,
  redateVote,
} from './lib/hazardVotes';
import { assertKeyLength } from './lib/idempotencyKeys';
import { enqueueActorNotification } from './lib/notificationQueue';
import { loadBlockedAuthorIds } from './lib/reportVisibility';
import { awardPointEvent, checkAndAwardBadges } from './lib/reputation';
import { couldBeAnyOf } from './lib/sightingHazards';
import { signedOut } from './lib/signedIn';
import { chipInput, latLng, literals } from './lib/validators';

/**
 * Re-confirming within this window refreshes the skater's existing vote in place rather than logging a
 * fresh audit row every time — a skater doing laps shouldn't spray rows. Note it is NOT a correctness
 * gate: counts are derived from *distinct users' latest votes* (`deriveHazardLifecycle`), so a stored
 * count is right regardless of the window. The window only governs row/audit granularity. Tunable in
 * Phase 07.
 */
export const CONFIRM_WINDOW_MS = 12 * 60 * 60 * 1000;

/** To someone whose sighting was said to be a hazard that isn't where they saw it any more. */
const HAZARD_MOVED_WORDS =
  'That hazard isn’t on the map where you saw it anymore, so your answer about it wasn’t added.';

/**
 * Cast a confirmation. Upserts this skater's single vote for the hazard, then recomputes the hazard's
 * lifecycle from the whole vote set via `@skating/core` and patches it.
 *
 * **One vote row per user per hazard** is the invariant that makes this safe *and* idempotent: a queued
 * confirmation that replays on flush updates the same row and re-derives the same counts, so a lost ack
 * can never double-count toward archival (the offline-path twin of the same-account abuse the
 * distinct-user derivation prevents).
 */
export const confirm = mutation({
  args: {
    hazardId: v.id('hazards'),
    verdict: literals(HAZARD_CONFIRM_VERDICTS),
    atCoord: v.optional(latLng),
    via: literals(HAZARD_CONFIRM_VIA),
    /**
     * When the skater actually observed it (epoch ms). Passed in rather than read from the clock so an
     * offline confirmation flushed hours later still stamps the moment they stood there. Clamped to
     * "not in the future" below.
     */
    observedAt: v.optional(v.number()),
    /** The report it was answered in: its id, or its key while it isn't up. It dates the answer after. */
    fromReport: v.optional(v.string()),
    /**
     * The sightings the skater said are this hazard, where that is what they answered. The answer counts
     * only while one of them still could be it (`couldBeAnyOf`).
     */
    sightings: v.optional(v.array(chipInput(SIGHTINGS))),
  },
  handler: async (ctx, { hazardId, verdict, atCoord, via, observedAt, fromReport, sightings }) => {
    const profile = await requireContributor(ctx);
    if (fromReport !== undefined) assertKeyLength(fromReport);
    const now = Date.now();
    // TODO(16+): fold into the uniform 16+ pass with legal (D41). A confirmation is public safety
    // content that moves a hazard's lifecycle, so minors are read-only here too.
    if (isMinor(profile.dateOfBirth, now)) {
      throw new ConvexError('Users under 18 cannot confirm hazards');
    }

    let hazard = await loadVisibleHazard(ctx, hazardId);
    if (!hazard) throw new ConvexError('Hazard not found');
    // Off the map with its ridge (D546), it takes no answers, one that waited for a signal included: its
    // clock would move on, and its author hear of it, for a place nobody is shown. One only past its own
    // time still does: somebody getting across is what brings it back.
    if (await ridgeGone(ctx, hazard)) throw new ConvexError(CROSSING_NO_ANSWER_WORDS);
    if (
      sightings !== undefined &&
      !(await couldBeAnyOf(
        ctx,
        hazard,
        normalizeSightings(sightings).slice(0, REPORT_MAX_CHIPS_PER_FIELD),
        now,
      ))
    ) {
      throw new ConvexError(HAZARD_MOVED_WORDS);
    }
    // **Everything below uses the resolved id, not the argument.** `loadVisibleHazard` follows the
    // merge chain (D80), so a vote arriving from a stale deep link — an on-ice notification sent
    // before the merge, a drawer left open — has to land on the pin that is actually carrying the
    // warning. Writing it against the tombstone instead would file a real observation somewhere no
    // lifecycle ever reads, which is the quietest possible way to lose a confirmation.
    //
    // This is not in tension with "confirmations are never re-pointed": that rule is about *existing*
    // statements at merge time, which are never rewritten. A vote cast *now* is about the ice in front
    // of the person casting it, and the survivor is what represents that ice.
    const targetId = hazard._id;

    // A future timestamp (device clock skew, or a client trying to freeze a pin as permanently fresh)
    // is clamped rather than trusted.
    const at = Math.min(observedAt ?? now, now);

    let existing = await findUserVote(ctx, targetId, profile._id);
    // The same report sent again with another day on it: its own answer is put right, not outranked by
    // the day it gave before.
    const again =
      fromReport !== undefined &&
      existing?.fromReport !== undefined &&
      (await reportNames(ctx, fromReport, profile._id)).includes(existing.fromReport);
    if (existing && again) {
      await redateVote(ctx, existing, at);
      existing = await findUserVote(ctx, targetId, profile._id);
      hazard = (await ctx.db.get(targetId)) ?? hazard;
    }
    // The look this report gave before, which what it says now replaces.
    const replaced = existing && again ? lastSawIt(existing) : undefined;
    let firstContribution: boolean;
    // A skater has the one answer, so of two reports' only one stands: the other's page says there's a
    // later one (D614), whichever of them was sent first.
    const stands = existing === null || at >= existing.createdAt;
    if (existing && !again) {
      const [name, said] = stands ? [existing.fromReport, existing.verdict] : [fromReport, verdict];
      await noteAnsweredAgain(ctx, name, {
        userId: profile._id,
        hazardId: targetId,
        verdict: said,
      });
    }
    if (existing) {
      // This skater already has a vote on this hazard: refresh it, unless what they say now is about
      // an earlier look than the one it holds (a late offline replay, or an old skate written up). Their
      // newer look stands, words and time: Thursday's answer dated Saturday would be one nobody gave.
      if (stands) {
        // What they'd said before it, for a clock that can't be read off this answer alone: one that says
        // it's gone, or one whose report can still be dated earlier. What this same report said last isn't
        // another sighting: it's the answer being put right.
        const before = again ? existing.stillThereAt : lastSawIt(existing);
        const keep =
          !saysStillPresent(verdict) ||
          fromReport !== undefined ||
          (before !== undefined && before > at);
        await ctx.db.patch(existing._id, {
          verdict,
          ...(atCoord ? { atCoord } : {}),
          via,
          createdAt: at,
          stillThereAt: keep ? before : undefined,
          fromReport,
          answeredAt: fromReport !== undefined ? now : undefined,
        });
      } else if (saysStillPresent(verdict) && !saysStillPresent(existing.verdict)) {
        // They have since said it's gone, and that stands. But they did see it then, which the clock
        // counts: the same two looks, sent up in the other order, would have.
        await ctx.db.patch(existing._id, {
          stillThereAt: Math.max(existing.stillThereAt ?? at, at),
        });
      }
      firstContribution = false;
    } else {
      await ctx.db.insert('hazardConfirmations', {
        hazardId: targetId,
        userId: profile._id,
        verdict,
        ...(atCoord ? { atCoord } : {}),
        via,
        createdAt: at,
        ...(fromReport !== undefined ? { fromReport, answeredAt: now } : {}),
      });
      firstContribution = true;
    }

    const votes = await recomputeLifecycle(ctx, hazard, profile._id, replaced);
    await maybeFlagNeverExisted(ctx, hazard, votes, profile._id);

    // Boost-only reputation (D50). Awarded once per user per hazard — on their first vote, not on every
    // re-confirm — so laps, verdict changes, and offline replays can't farm points. Now routed through
    // `awardPointEvent` so it finally bumps the confirmer's `reputationPoints` (the Phase-06 retrofit),
    // then recomputes their badges (a confirmation feeds the `Watchdog` count).
    if (firstContribution) {
      await awardPointEvent(ctx, {
        userId: profile._id,
        reason: 'hazard_confirmed',
        refId: targetId,
      });
      await checkAndAwardBadges(ctx, profile._id);
    }

    // Author-side corroboration (D50, new): once ≥2 **peers** have confirmed (the author's own votes are
    // excluded from `confirmCount`, D54), the hazard's author earns `hazard_corroborated` — once per
    // hazard. Independent of who is confirming, so it fires even when the confirmer isn't the author.
    await maybeAwardHazardCorroboration(ctx, targetId);
  },
});

/**
 * Award `hazard_corroborated` the first time a pin's peer confirmations reach the threshold (D50).
 * Idempotent per (author, hazard): a prior ledger row short-circuits, so a 3rd/4th confirm — or an
 * offline replay — never re-awards. Recomputes badges on award (the confirm count can push `Hazard
 * Spotter` over its line when thumbs are also present).
 *
 * **The count is the cluster's, and every distinct reporter is credited once** (D80). Duplicates were
 * splitting this the same way they split the alert escalation: three people confirm a real ridge across
 * three pins, no single pin reaches the bar, and nobody is credited for a hazard the community plainly
 * corroborated. Reading the cluster fixes both halves at once — the bar is met by what was actually
 * said, and it is met for each person who independently drew the thing, not only for whoever happened
 * to file the pin that got the votes.
 *
 * **Once per person per cluster, not once per row**, which is the difference between crediting a
 * sighting and paying for pins. One skater who marks the same ridge twice authored two members of one
 * cluster; awarding per row would hand them the reputation twice for one observation, and the points
 * feed the D50 trust class. So the award is keyed to the **earliest member that person authored** —
 * earliest because the canonical order is stable, which keeps the ledger row idempotent as the cluster
 * grows. Two *different* people each drawing the ridge is still two awards: that is two independent
 * sightings, and it is the whole reason a cluster is better evidence than a pin.
 */
async function maybeAwardHazardCorroboration(
  ctx: MutationCtx,
  hazardId: Id<'hazards'>,
): Promise<void> {
  const hazard = await ctx.db.get(hazardId);
  if (!hazard) return;
  const scope = await clusterScopeFor(ctx, hazard);
  const consensus = (await poolConsensus(ctx, scope)).get(hazard._id);
  // No pooled entry means a singleton — read the row, exactly as this did before A05c.
  if ((consensus?.confirmCount ?? hazard.confirmCount) < HAZARD_CORROBORATION_MIN_CONFIRMS) return;

  const byId = new Map(scope.map((h) => [h._id as string, h]));
  const members = (consensus?.memberIds ?? [hazard._id])
    .map((id) => byId.get(id) ?? (id === hazard._id ? hazard : undefined))
    .filter((h): h is Doc<'hazards'> => h !== undefined);

  // One entry per author, holding every member they drew — `members` is in canonical order (earliest
  // sighting first), so the first id per author is stable as the cluster grows.
  const byAuthor = new Map<Id<'profiles'>, Id<'hazards'>[]>();
  for (const member of members) {
    const owned = byAuthor.get(member.createdByUserId);
    if (owned) owned.push(member._id);
    else byAuthor.set(member.createdByUserId, [member._id]);
  }

  for (const [authorId, ownedIds] of byAuthor) {
    // No per-member re-check of the bar, and that is a fact about `clusterConsensus` rather than a
    // shortcut: every member's author is in the witness set by construction, so every member's count
    // is `witnesses - 1`. The number is uniform across a cluster, and one member clearing the bar
    // means all of them have.
    //
    // The idempotency check spans **all** of this author's members, not just the one being awarded.
    // Keying it to a single row would re-award whenever an earlier pin of theirs joined the cluster
    // later — a backdated `capturedAt` on an offline flush is enough — and re-awarding on cluster
    // *growth* is the same defect as awarding per row, arriving more slowly.
    let already = false;
    for (const ownedId of ownedIds) {
      const prior = await ctx.db
        .query('pointEvents')
        .withIndex('by_user', (q) => q.eq('userId', authorId))
        .filter((q) => q.eq(q.field('reason'), 'hazard_corroborated'))
        .filter((q) => q.eq(q.field('refId'), ownedId))
        .first();
      if (prior) {
        already = true;
        break;
      }
    }
    if (already) continue;
    await awardPointEvent(ctx, {
      userId: authorId,
      reason: 'hazard_corroborated',
      refId: ownedIds[0] as Id<'hazards'>,
    });
    await checkAndAwardBadges(ctx, authorId);
  }
}

/** Everything the report an answer names itself by goes by: its key before it's up, and its id after. */
async function reportNames(
  ctx: MutationCtx,
  fromReport: string,
  authorId: Id<'profiles'>,
): Promise<string[]> {
  const id = ctx.db.normalizeId('reports', fromReport);
  const report = id === null ? null : await ctx.db.get(id);
  return report?.authorId === authorId ? answerKeys(report) : [fromReport];
}

/**
 * Leaves word on the report named, if it's this skater's and up, that they've answered about this hazard
 * again: what it said of it, once. The row it was is another answer's now.
 */
async function noteAnsweredAgain(
  ctx: MutationCtx,
  name: string | undefined,
  {
    userId,
    ...answer
  }: Pick<Doc<'hazardConfirmations'>, 'hazardId' | 'verdict'> & { userId: Id<'profiles'> },
): Promise<void> {
  if (name === undefined) return;
  const id = ctx.db.normalizeId('reports', name);
  const report =
    id !== null
      ? await ctx.db.get(id)
      : await ctx.db
          .query('reports')
          .withIndex('by_idempotency_key', (q) => q.eq('idempotencyKey', name))
          .first();
  if (report?.authorId !== userId) return;
  const rest = (report.answeredAgain ?? []).filter((a) => a.hazardId !== answer.hazardId);
  if (rest.length >= REPORT_ANSWERS_READ) return;
  await ctx.db.patch(report._id, { answeredAgain: [...rest, answer] });
}

/**
 * This user's current vote on a hazard, if any. `confirm` keeps one row per (user, hazard), so there is
 * normally at most one — but we `collect()` and take the latest rather than `.unique()` on purpose:
 * `.unique()` *throws* if a stray duplicate ever exists (a pre-invariant row, a backfill), which would
 * brick `confirm` for that hazard entirely. Tolerating duplicates keeps the mutation robust; the count
 * derivation already collapses multiple rows per user to their latest, so the counts stay correct.
 */
async function findUserVote(
  ctx: MutationCtx,
  hazardId: Id<'hazards'>,
  userId: Id<'profiles'>,
): Promise<Doc<'hazardConfirmations'> | null> {
  const rows = await ctx.db
    .query('hazardConfirmations')
    .withIndex('by_hazard_and_user', (q) => q.eq('hazardId', hazardId).eq('userId', userId))
    .collect();
  if (rows.length === 0) return null;
  return rows.reduce((latest, row) => (row.createdAt >= latest.createdAt ? row : latest));
}

/**
 * Re-derive the hazard's lifecycle from every vote and patch the stored counts/status.
 *
 * `voterId` is the skater whose vote triggered this recompute — the actor for the author's
 * `hazard_confirmation` notification (A08 §2.2), which fires **on a phase transition, never per vote**
 * (founder call). Per-vote notifications would turn a confirmation loop into a scoreboard, and D65's
 * "never existed" verdict makes it worse: that verdict also files a moderation flag, so a per-vote
 * notice would forward what is effectively an accusation, one voter at a time. The lifecycle change
 * — confirmed, healing, disputed, archived — is both quieter and the only thing the author can act on.
 */
async function recomputeLifecycle(
  ctx: MutationCtx,
  hazard: Doc<'hazards'>,
  voterId: Id<'profiles'>,
  /** The look a report gave and has now put right: the clock goes back if that was all that held it. */
  replaced?: number,
): Promise<HazardVoteRecord[]> {
  const records = await hazardVotes(ctx, hazard._id);
  const derived = deriveHazardLifecycle(records, {
    authorId: hazard.createdByUserId,
    createdAt: hazard.firstReportedAt,
    priorStatus: hazard.status,
    // Only a passage marker can reach `disputed` (D64) — the type is what decides whether a
    // below-threshold "gone" vote is conservative disclosure or an invitation to ignore a warning.
    isPassage: isPassageMarker(hazard.type),
  });
  // No answer moves the clock back, but one put right in its own report. The one other row it could is an old one, whose skater said "still there"
  // and then "gone" before the vote kept both (`stillThereAt`): one more "gone" there must not drop the
  // warning to the day it was first posted.
  const next = {
    ...derived,
    lastConfirmedAt:
      hazard.lastConfirmedAt === replaced
        ? derived.lastConfirmedAt
        : Math.max(derived.lastConfirmedAt, hazard.lastConfirmedAt),
  };

  // A confirmation that advances the decay clock (`lastConfirmedAt`) invalidates the stored weather
  // multiplier (Phase 10 / D56): the decay cron computed `decayMultiplier`/`snowHidden` over the *old*
  // "since last confirmed" window, so applying them to the new epoch would show the wrong freshness
  // bucket until the next cron pass (up to ~3h). Clear them and the refresh stamp — the read path then
  // fails open to plain base decay (which a just-confirmed pin reads as fresh anyway, never *less*
  // visible), and dropping `weatherAdjustedAt` lets the cron recompute against the new window on its
  // very next tick (its cadence gate no longer defers this hazard). A vote that leaves `lastConfirmedAt`
  // unchanged (e.g. `fully_healed`) keeps the still-valid multiplier — its window is unchanged.
  const clockAdvanced = next.lastConfirmedAt !== hazard.lastConfirmedAt;
  const hasStoredWeather =
    hazard.decayMultiplier !== undefined ||
    hazard.snowHidden !== undefined ||
    hazard.weatherAdjustedAt !== undefined;
  // When the pin left the lake (B01-3b): stamped once, the vote that archived it — never moved
  // after, so a vote cast later can't rewrite a past winter.
  const leftLake =
    hazard.status !== 'archived' && next.status === 'archived' && hazard.leftLakeAt === undefined
      ? { leftLakeAt: Date.now() }
      : {};
  await ctx.db.patch(hazard._id, {
    ...next,
    ...leftLake,
    ...(clockAdvanced && hasStoredWeather
      ? { decayMultiplier: undefined, snowHidden: undefined, weatherAdjustedAt: undefined }
      : {}),
  });
  // A vote that archived the pin takes it off the map card too (A06c §5). Only a `status` change can
  // do that, so this is cheap in the common case: the recompute short-circuits on an unchanged
  // summary rather than writing the body again.
  // No library fact counts hazards: the summary only (B01-3b).
  await recomputeBodySummary(ctx, hazard.waterBodyId, undefined, undefined, false);

  // The author's notification hangs off the *phase* changing — the same event the map re-renders on.
  // Through the settle queue (D169): the flush re-reads the phase, so a vote flipped back inside the
  // window sends nothing, and two transitions inside it report only where the pin ended up. A slide
  // back to `provisional` (a confirmer changing their mind) isn't news anyone can act on, so it's the
  // one destination that stays quiet.
  const isPassage = isPassageMarker(hazard.type);
  const before = hazardLifecyclePhase(
    {
      status: hazard.status,
      healingState: hazard.healingState ?? 'none',
      confirmCount: hazard.confirmCount,
    },
    isPassage,
  );
  const after = hazardLifecyclePhase(next, isPassage);
  if (after !== before && after !== 'provisional') {
    await enqueueActorNotification(ctx, {
      recipientId: hazard.createdByUserId,
      actorId: voterId,
      targetId: hazard._id,
      trigger: {
        kind: 'hazard_lifecycle',
        hazardId: hazard._id,
        phase: after,
        actorIds: [voterId],
      },
    });
  }
  return records;
}

/**
 * Tell a moderator when the community says a pin was never real (D65).
 *
 * `never_existed` archives on the same two votes as `fully_healed` — they agree about the present, and
 * the map shows the present — but only this one is a claim about the **report**. "It healed" is the ice
 * changing, which is what the app is for; "there was never anything here" means a pin was in the wrong
 * place, or somebody made it up. Archiving that quietly would let a pattern of fabricated hazards
 * disappear one archive at a time, which is exactly the pattern worth seeing.
 *
 * `unsafe_false_report` is the existing reason for it, and the flag never hides anything by itself —
 * moderation and lifecycle stay separate axes (D3), so the archive is the community's decision and the
 * flag is a moderator's to judge.
 *
 * **State-shaped, so `countsAsOccurrence: false`.** This runs on every vote, and the same two people
 * changing their minds back and forth must not inflate the occurrence count a moderator reads.
 */
async function maybeFlagNeverExisted(
  ctx: MutationCtx,
  hazard: Doc<'hazards'>,
  votes: readonly HazardVoteRecord[],
  reporterId: Id<'profiles'>,
): Promise<void> {
  // Distinct non-author users whose *current* verdict is `never_existed` — the same one-skater-one-
  // opinion rule the counts are derived under, so two votes from one account can't reach the line.
  const latest = new Map<string, HazardVoteRecord>();
  for (const vote of votes) {
    const prior = latest.get(vote.userId);
    if (!prior || vote.at >= prior.at) latest.set(vote.userId, vote);
  }
  let neverCount = 0;
  for (const vote of latest.values()) {
    if (vote.userId === hazard.createdByUserId) continue;
    if (vote.verdict === 'never_existed') neverCount += 1;
  }
  if (neverCount < DEFAULT_REMOVAL_THRESHOLD) return;

  await fileOrBumpAutoFlag(ctx, {
    targetType: 'hazard',
    targetId: hazard._id,
    reason: 'unsafe_false_report',
    flaggerId: reporterId,
    note: `${neverCount} skaters reported that nothing was ever at this pin.`,
    countsAsOccurrence: false,
  });
}

/** One vote as the drawer reads it: who cast it only where they're named, and on the reader's own (D65). */
export type ConfirmationView = Omit<
  Doc<'hazardConfirmations'>,
  'userId' | 'stillThereAt' | 'fromReport' | 'answeredAt' | 'atCoord'
> & {
  userId?: Id<'profiles'>;
  isAuthor: boolean;
  displayName?: string;
};

/**
 * The confirmation history for a hazard's detail drawer — newest first, **with names** (D65).
 *
 * A confirmation from someone whose history you can look at carries weight a bare count doesn't; that
 * is the whole argument for D50's boost-only trust. But a confirmation is a sharper disclosure than a
 * report: it says a named person stood at a *point* at a *time*, where a report is lake-level.
 *
 * So the name follows the consent the skater already gave. `profileVisibility: 'public'` means
 * searchable and browsable, and those confirmers are named; a private profile is **counted and not
 * named**. Reusing that flag beats inventing a per-confirmation consent, and minors are forced private
 * (D41), so they are never named by construction.
 *
 * **Across a block, either way, a confirmer is counted and not named too** (D719), without their id, as the
 * reporter is (`hazards.get`, D32). The answer itself stays: a block never takes safety content away (D3),
 * and the count is what the pin is judged on. Staff who read content still see who.
 *
 * **The hazard's own author is named but flagged `isAuthor`**, because the drawer must not list them
 * among the confirmers: `confirmCount` excludes the author by construction (D54 — vouching for your
 * own report isn't independent evidence), so a client that names every `still_there` voter can print
 * more names than the count it prints them under, and print the reporter as their own corroborator one
 * line below "reported by" them. Flagged rather than dropped: the vote is real, it can restart the
 * clock, and a moderator reading the history should see it.
 */
export const listForHazard = query({
  args: { hazardId: v.id('hazards') },
  handler: async (ctx, { hazardId }): Promise<ConfirmationView[]> => {
    const hazard = await loadVisibleHazard(ctx, hazardId);
    if (!hazard) return [];
    // **The resolved id, not the argument** (D80). `loadVisibleHazard` follows the merge chain, so a
    // permalink to a folded-away pin renders the survivor — and reading votes off the argument would
    // then list the *tombstone's* confirmers under the survivor's count, two numbers about two
    // different pins sitting one line apart. `confirm` resolves the same way, so this is simply where
    // those votes now live.
    const rows = await ctx.db
      .query('hazardConfirmations')
      .withIndex('by_hazard', (q) => q.eq('hazardId', hazard._id))
      .collect();
    // Each skater's current answer is what the drawer lists; what they said before it is the clock's.
    // Where they stood to give it is nobody else's, named or not.
    const votes = rows.map(
      ({ stillThereAt: _, fromReport: _in, answeredAt: _at, atCoord: _from, ...vote }) => vote,
    );
    // One profile read per distinct confirmer, cached — a hazard the community is actively
    // maintaining is exactly the one with the most votes, so this must not be a read per *vote*.
    // A signed-out caller gets every vote, without who cast it: no name, no profile id (B07-2).
    if (await signedOut(ctx)) {
      return votes
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(({ userId, ...vote }) => ({ ...vote, isAuthor: userId === hazard.createdByUserId }));
    }
    const viewer = await getCurrentProfile(ctx);
    const names = new Map<Id<'profiles'>, string | undefined>();
    if (!hasCapability(viewer, 'content.read')) {
      for (const id of await loadBlockedAuthorIds(ctx, viewer?._id ?? '')) {
        names.set(id as Id<'profiles'>, undefined);
      }
    }
    const named = await Promise.all(
      votes
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(async (vote) => {
          if (!names.has(vote.userId)) {
            const profile = await ctx.db.get(vote.userId);
            names.set(
              vote.userId,
              profile && profile.profileVisibility === 'public' ? profile.displayName : undefined,
            );
          }
          const displayName = names.get(vote.userId);
          // Counted and not named is without the id too. A reader's own vote keeps theirs, which is how the
          // page finds what they said.
          const { userId, ...uncredited } = vote;
          return {
            ...(displayName !== undefined || userId === viewer?._id ? vote : uncredited),
            isAuthor: userId === hazard.createdByUserId,
            ...(displayName !== undefined ? { displayName } : {}),
          };
        }),
    );
    return named;
  },
});
