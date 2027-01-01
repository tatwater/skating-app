/**
 * An author withdrawing their own hazard (founder ruling, 2026-11-13): "any hazard that has
 * confirmations from other users shouldn't be able to be deleted, only hazards that are either
 * disputed or have no interactions at all."
 *
 * **What a withdrawal says.** "This was never here, or not here" — D65's sense, the one `never_existed`
 * votes carry — never "it healed". So the pin leaves as if it had not been posted: its
 * `moderationStatus` becomes `removed` and its lifecycle `status` is left exactly where it was. Every
 * skater-facing read gates on moderation (`isUserVisibleHazard`), so the pin simply stops being drawn;
 * nothing archives it, retires it or marks it healed, which are the states that read as an all-clear
 * on ice (D3).
 *
 * **When it is allowed.** While no other skater has said it is there: another skater's `still_there`
 * or `healing_unsafe` blocks it — the warning is theirs now as much as the author's. No votes, or only
 * others' `fully_healed` / `never_existed`, leave it withdrawable; the author's own votes never count
 * either way. **Another skater's crossing marked on it blocks it too** (founder, 2026-12-30): it says the ridge was
 * there, and it would leave the map with it. **So does another skater's answer on a crossing its author marked on
 * it**, whichever answer (D613): the crossing would go too, and their word with it. That's the rule a move of
 * the ridge has always had (`hazardReshape`). A moderator having acted on it does not block it (their verdict stays on the record,
 * as on any withdrawn content), except a promotion to a permanent feature, which made it the lake's.
 *
 * **Never: a pin joined to others' records** (founder ruling, 2026-11-13). Once a pin is folded
 * together with other people's pins (a merge's tombstone or its survivor), or counted in a
 * cross-season pattern, or made a permanent feature by a moderator, it is a shared record — the same
 * principle as another skater confirming it — and stays up.
 *
 * Final like any author withdrawal (D248): nothing restores it, and it is erased 30 days on unless a
 * verdict or an open flag holds it (`erasure`).
 */

import {
  drawnHazardKey,
  type HazardVerdict,
  type HoldingAnswer,
  holdingAnswers,
  isAnswerPin,
  type StaysUp,
  sightingKey,
  sightingsOf,
  staysUpLine,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { type MutationCtx, mutation, type QueryCtx, query } from './_generated/server';
import { writeAudit } from './lib/audit';
import { currentContributor, requireProfile } from './lib/auth';
import { AUTHOR_DELETE_REASON } from './lib/authorDeletion';
import { recomputeBodySummary } from './lib/bodySummary';
import { syncPassTasks } from './lib/corpusPass';
import { crossingsShownOn, isOffMap, othersCross, ownCrossings } from './lib/crossingTies';
import { refreshClockOf } from './lib/eraseClock';
import { ReadBudget } from './lib/readBudget';
import { MAX_BODY_CLUSTERS } from './lib/recurrence';
import { syncWithdrawal } from './lib/withdrawals';

/** The refusals, worded once for the mutation and its tests. */
export const HAZARD_WITHDRAW_REFUSALS = {
  notYours: 'Only the person who posted this hazard can withdraw it.',
  feature:
    'A moderator made this hazard a permanent feature of the lake, so it is a shared record now and stays up.',
  joined:
    // Not "other skaters'": merge and recurrence don't look at who posted, so the others may be the
    // author's own pins from another day or season.
    'This hazard has been combined with other reports of the same spot, so it is a shared record now and stays up.',
  unknown:
    "This lake's record of past hazards is too large to check this one against, so it stays up.",
} as const;

/** What holds a hazard up: which reason, and what the other skater said where that's the reason. */
type HeldUp = { why: StaysUp; said?: HazardVerdict };

/** The refusal of taking it back: the line its page has already, and what they can still do. */
export function withdrawRefusalWords({ why, said }: HeldUp, type: Doc<'hazards'>['type']): string {
  if (why === 'feature' || why === 'joined' || why === 'unknown')
    return HAZARD_WITHDRAW_REFUSALS[why];
  const line = staysUpLine(why, { type, said });
  if (why === 'crowded') return `${line} Take some of them back first.`;
  return `${line} You can still say what you see now.`;
}

/**
 * What another skater has said that there's still something here, or `null`. Exact, with no cap to reach: a skater
 * has one vote row per hazard (`hazardConfirmations.confirm` patches theirs in place), so within one
 * verdict the author owns at most a row — a few, from rows older than that upsert — and the read
 * stops at the first row that is someone else's.
 */
async function othersSayItIsThere(
  ctx: QueryCtx,
  hazard: Doc<'hazards'>,
): Promise<HoldingAnswer | null> {
  return othersAnswer(ctx, hazard, holdingAnswers(hazard.type));
}

/** Which of these another skater has given on it, the first there is one of. */
async function othersAnswer<V extends HazardVerdict>(
  ctx: QueryCtx,
  hazard: Doc<'hazards'>,
  verdicts: readonly V[],
): Promise<V | null> {
  for (const verdict of verdicts) {
    const someoneElse = await ctx.db
      .query('hazardConfirmations')
      .withIndex('by_hazard_and_verdict', (q) =>
        q.eq('hazardId', hazard._id).eq('verdict', verdict),
      )
      .filter((q) => q.neq(q.field('userId'), hazard.createdByUserId))
      .first();
    if (someoneElse) return verdict;
  }
  return null;
}

/** On a crossing, the one to be warier of first: which of several is told (D3). */
const CROSSING_ANSWERS: readonly HazardVerdict[] = [
  'healing_unsafe',
  'fully_healed',
  'never_existed',
  'still_there',
];

/**
 * What another skater has answered on a crossing this ridge's author marked on it, or that there are too many
 * to look at them all: an answer nobody could be told of would leave the map with its crossing. One a
 * moderator took down is on nobody's map to be answered on.
 */
async function othersOnItsCrossings(ctx: QueryCtx, hazard: Doc<'hazards'>): Promise<HeldUp | null> {
  const { crossings, more } = await ownCrossings(ctx, hazard);
  for (const crossing of crossings) {
    if (crossing.moderationStatus === 'removed') continue;
    const said = await othersAnswer(ctx, crossing, CROSSING_ANSWERS);
    if (said !== null) return { why: 'crossing_answered', said };
  }
  return more ? { why: 'crowded' } : null;
}

type LakePatterns = readonly Doc<'hazardRecurrence'>[];

/** A lake's cross-season patterns, one past the cap so that a read that reaches it says so. */
const lakePatterns = (ctx: QueryCtx, waterBodyId: Id<'waterBodies'>): Promise<LakePatterns> =>
  ctx.db
    .query('hazardRecurrence')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(MAX_BODY_CLUSTERS + 1);

/**
 * Whether merge or recurrence machinery has joined this pin to others — `'unknown'` when the lake's
 * patterns run past what is read. Every pattern on the lake is read (one more than the cap, so a read
 * that reaches it says so): a cap that silently dropped the pattern this pin is in would let a shared
 * record be withdrawn, and an unknown is never "not joined".
 */
export async function isJoined(
  ctx: QueryCtx,
  hazard: Doc<'hazards'>,
  /** Its lake's patterns, where the caller asks about several pins on the one lake. */
  known?: LakePatterns,
): Promise<boolean | 'unknown'> {
  if (hazard.mergedIntoHazardId !== undefined) return true;
  const folded = await ctx.db
    .query('hazards')
    .withIndex('by_merged_into', (q) => q.eq('mergedIntoHazardId', hazard._id))
    .first();
  if (folded) return true;
  const patterns = known ?? (await lakePatterns(ctx, hazard.waterBodyId));
  const joined = patterns.some(
    (p) => p.memberHazardIds.includes(hazard._id) || p.representativeHazardId === hazard._id,
  );
  if (joined) return true;
  return patterns.length > MAX_BODY_CLUSTERS ? 'unknown' : false;
}

/** Why this author can't withdraw this hazard now, in words, or `null` when they can. */
export async function hazardWithdrawRefusal(
  ctx: QueryCtx,
  hazard: Doc<'hazards'>,
  authorId: Id<'profiles'>,
): Promise<string | null> {
  if (hazard.createdByUserId !== authorId) return HAZARD_WITHDRAW_REFUSALS.notYours;
  const held = await staysUp(ctx, hazard);
  return held === null ? null : withdrawRefusalWords(held, hazard.type);
}

/** Which of them holds this one, or `null` when it can go: the one rule, for its page and the mutation. */
async function staysUp(
  ctx: QueryCtx,
  hazard: Doc<'hazards'>,
  patterns?: LakePatterns,
): Promise<HeldUp | null> {
  // A feature on the map, asked, never the backlink alone: a demote's job clears its pins' backlinks
  // in steps (B01-7d, `featureMembers.ts`), so for moments a pin can point at a feature off the map.
  if (
    hazard.promotedToFeatureId !== undefined &&
    (await ctx.db.get(hazard.promotedToFeatureId))?.active === true
  ) {
    return { why: 'feature' };
  }
  const joined = await isJoined(ctx, hazard, patterns);
  if (joined === 'unknown') return { why: 'unknown' };
  if (joined) return { why: 'joined' };
  const said = await othersSayItIsThere(ctx, hazard);
  if (said !== null) return { why: 'confirmed', said };
  if (await othersCross(ctx, hazard)) return { why: 'crossed' };
  return othersOnItsCrossings(ctx, hazard);
}

/**
 * What its report keeps of one its author had moved since, so as to tell them that it's gone
 * (`movedThenTakenBack`). Put up by an answer, that's the answer, while the report still says it: the report
 * has stopped saying where that was. Filed with the hazard form, it's what it was: but not a crossing tied to a
 * ridge, which moves when its ridge does, and may never have been moved by anybody.
 */
function movedThenGone(hazard: Doc<'hazards'>, report: Doc<'reports'>): string | undefined {
  const key = hazard.fromSighting;
  if (hazard.movedAt === undefined) return undefined;
  if (key === undefined)
    return !isAnswerPin(hazard) &&
      hazard.crossesHazardId === undefined &&
      report.hazardIdsCreated.includes(hazard._id)
      ? drawnHazardKey(hazard.type)
      : undefined;
  // Two can have come of one answer, taken off and given again: this is the one that moved, or it isn't.
  if (!report.movedSightings?.includes(key)) return undefined;
  if (report.movedThenTakenBack?.includes(key)) return undefined;
  return sightingsOf(report).some((s) => sightingKey(s) === key) ? key : undefined;
}

/**
 * Take the author's own pin off the map. The caller has asked `hazardWithdrawRefusal`, and refreshes the
 * lake's card once, however many went.
 *
 * **A ridge takes the crossings its author marked on it along** (D546), each held to the same rule as if
 * they'd taken it back themselves. One that has to stay on record isn't touched, and isn't on the map either:
 * a crossing is only ever drawn while its ridge is (`lib/crossingTies`). There's never one of anybody
 * else's to leave behind: it would have kept the ridge up.
 */
export async function withdrawHazard(
  ctx: MutationCtx,
  hazard: Doc<'hazards'>,
  now: number,
): Promise<void> {
  // Moderation only, never the lifecycle: `status` stays as it was, so the pin is gone, not healed.
  await ctx.db.patch(hazard._id, { moderationStatus: 'removed', authorDeletedAt: now });
  // The report it was made in no longer has it, so nothing that lists or counts its hazards does.
  const report = hazard.originReportId ? await ctx.db.get(hazard.originReportId) : null;
  if (report !== null) {
    const listed = report.hazardIdsCreated.includes(hazard._id);
    const moved = movedThenGone(hazard, report);
    if (listed || moved !== undefined) {
      await ctx.db.patch(report._id, {
        ...(listed
          ? { hazardIdsCreated: report.hazardIdsCreated.filter((id) => id !== hazard._id) }
          : {}),
        ...(moved !== undefined
          ? { movedThenTakenBack: [...(report.movedThenTakenBack ?? []), moved] }
          : {}),
      });
    }
  }
  // Its Promotion candidates task leaves `gone` at once (B01-7d, GR36): the drift repair walks open
  // tasks only, so a pin left hidden and then withdrawn would stay decided — and once erased 30
  // days on, its row on the Left hidden tab would have no pin to draw.
  await syncPassTasks(ctx, 'candidate', [hazard._id]);
  await writeAudit(ctx, {
    actorId: hazard.createdByUserId,
    action: 'author_delete',
    targetType: 'hazard',
    targetId: hazard._id,
    reason: AUTHOR_DELETE_REASON,
    metadata: { priorStatus: hazard.moderationStatus, newStatus: 'removed' },
    createdAt: now,
  });
  const withdrawn = { ...hazard, moderationStatus: 'removed' as const, authorDeletedAt: now };
  await refreshClockOf(ctx, new ReadBudget(), 'hazard', withdrawn, now);
  // On their record's Deleted list, unless a decision holds it (`lib/withdrawals`).
  await syncWithdrawal(ctx, 'hazard', hazard._id, withdrawn);
  const crossings = (await ownCrossings(ctx, hazard)).crossings.filter(
    (crossing) => crossing.moderationStatus === 'visible',
  );
  if (crossings.length === 0) return;
  // Read once for all of them: a lake's patterns can be a thousand rows.
  const patterns = await lakePatterns(ctx, hazard.waterBodyId);
  for (const crossing of crossings) {
    if ((await staysUp(ctx, crossing, patterns)) === null) await withdrawHazard(ctx, crossing, now);
  }
}

/** What a hazard's author is told of taking it back: that they can, or what keeps it up. */
export type TakeBackOffer =
  | {
      open: true;
      /** How many crossings its author marked on it come off the map with it. */
      crossings: number;
    }
  | ({ open: false } & HeldUp);

/**
 * Can the reader take this hazard back, and if not, why? `null` for anyone who didn't post it, and for one
 * that couldn't be and is off the map already: *it stays on the map* isn't true of it. `withdraw`
 * asks the same rule again, so what changes after this answer still counts. It never says who confirmed
 * it, only that someone did.
 */
export const offer = query({
  args: { hazardId: v.id('hazards') },
  handler: async (ctx, { hazardId }): Promise<TakeBackOffer | null> => {
    const profile = await currentContributor(ctx);
    const hazard = profile === null ? null : await ctx.db.get(hazardId);
    if (!profile || !hazard || hazard.createdByUserId !== profile._id) return null;
    const [held, now] = [await staysUp(ctx, hazard), Date.now()];
    if (held !== null) return (await isOffMap(ctx, hazard, now)) ? null : { open: false, ...held };
    const shown = hazard.moderationStatus === 'visible' && hazard.status === 'active';
    return { open: true, crossings: shown ? await crossingsShownOn(ctx, hazard, now) : 0 };
  },
});

/** The author withdraws their own hazard: gone from the map as if never posted. Idempotent. */
export const withdraw = mutation({
  args: { hazardId: v.id('hazards') },
  handler: async (ctx, { hazardId }) => {
    const profile = await requireProfile(ctx);
    const hazard = await ctx.db.get(hazardId);
    if (!hazard) throw new ConvexError('Hazard not found');
    if (hazard.createdByUserId !== profile._id) {
      throw new ConvexError(HAZARD_WITHDRAW_REFUSALS.notYours);
    }
    if (hazard.authorDeletedAt !== undefined) return hazardId;
    const refusal = await hazardWithdrawRefusal(ctx, hazard, profile._id);
    if (refusal) throw new ConvexError(refusal);

    await withdrawHazard(ctx, hazard, Date.now());
    // It leaves the lake's card with the map (A06c §5).
    await recomputeBodySummary(ctx, hazard.waterBodyId, undefined, undefined, false);
    return hazardId;
  },
});
