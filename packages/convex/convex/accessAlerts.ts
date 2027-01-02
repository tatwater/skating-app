/**
 * Access alerts — "temporarily inaccessible" as a decaying community claim (A06d Workstream 3 / D73).
 *
 * ## Why this is not a note
 *
 * *"Road closed south of the gate until repairs are done"* is the most useful sentence on a lake page
 * and the one most certain to be wrong. It is correct the day it is written and wrong by spring, and
 * nothing in the system knows the difference — because nothing is ever asked. So a blocker is modeled
 * like a hazard: somebody asserts it, others confirm or deny, and absent either it expires on its own.
 * Freshness is enforced by the people who benefit from it, which is the only enforcement that scales.
 *
 * ## The two things this deliberately does NOT borrow from hazards
 *
 * **1. The decay.** A locked gate does not thaw. Applying D56's weather multiplier would let a warm
 * week silently expire every road closure in the corpus, and the failure would be invisible because
 * expiring is what an alert is *supposed* to do. The lifecycle math lives in `@skating/core`'s
 * `accessAlert.ts`, which imports nothing from `hazardWeatherDecay`.
 *
 * **2. The vote asymmetry.** Hazards need two votes to retire and one to confirm, because a wrong
 * "all clear" on ice can kill someone. A gate is not ice: being wrong in either direction costs a
 * wasted drive. Importing that caution here would be caution with nothing to protect.
 *
 * ## And the one thing it never does
 *
 * **An alert annotates; it never suppresses.** A blocked launch on a lake with three others must not
 * silence the lake in drive-time notifications, for the same reason a hazard never hides a body. Every
 * read here returns alerts *alongside* access points, and none goes missing for being about a blocked one. The
 * one thing that keeps a finding back is its launch or lot being hidden, and then from everyone but its author
 * and staff: {@link toldOf}, which every read handing findings to a skater goes through (D770).
 *
 * ## How long a withdrawn claim is kept
 *
 * **An alert its author retracted is kept 30 days, then erased** (D248; founder call 2026-11-13:
 * "follow the 30-day pattern"), and longer only while something holds it: an open flag on it, or a
 * moderator's verdict — a retraction recorded on the withdrawn alert, kept as evidence of a pattern of
 * bad claims, until a moderator overturns it. A moderator's own retraction of someone else's live
 * alert is their decision on the claim, not the author's withdrawal: that row stays.
 */

import {
  ACCESS_ALERT_NOTE_MAX_CHARS,
  ACCESS_ALERT_TTL_MS,
  ACCESS_NOTE_ABOUT,
  ACCESS_NOTE_NEEDED,
  type AccessAlertKind,
  type AccessAlertVote,
  type AccessNoteAbout,
  type AccessReportReason,
  accessAlertExpiryFor,
  accessAlertIsLive,
  accessAlertKindOf,
  accessReasonNeedsNote,
  alertRetractionByAuthor,
  currentSeason,
  deriveAccessAlertLifecycle,
  IDEMPOTENCY_KEY_MAX_CHARS,
  isAccessReportReason,
  isMinor,
  noonOf,
  noteIsOfSpot,
  ONE_LOT,
  type PartOfDay,
  partOfDay,
  RETRACT_REFUSALS,
  seasonEndMs,
  seasonOf,
  tooLongMessage,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalMutation,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import { MAX_ACCESS_ROWS_PER_BODY, MAX_LOT_LINKS_SCANNED } from './lib/accessLimits';
import { applyRetraction } from './lib/alertRetraction';
import { writeAudit } from './lib/audit';
import {
  getCurrentProfile,
  hasCapability,
  requireCapability,
  requireContributor,
} from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { recordVerdict, standingVerdictsOn } from './lib/contentVerdicts';
import {
  ACCESS_ALERT_KINDS,
  ACCESS_ALERT_TARGETS,
  ACCESS_ALERT_VERDICTS,
  ACCESS_REASONS,
} from './lib/enums';
import { authorRetracted, refreshClockOf, refreshEraseClock } from './lib/eraseClock';
import { lineHidden } from './lib/hiddenSpot';
import { lakeClock } from './lib/lakeTimeZone';
import { lotServesBody } from './lib/lots';
import { enqueueModeratorDecision } from './lib/notificationQueue';
import { ownContentRefusal } from './lib/ownContent';
import { type LaunchNamesRead, launchNameOf, launchNamesRead, namesOfLake } from './lib/putInNames';
import { DOC_MAX, ReadBudget } from './lib/readBudget';
import {
  accessNoteOf,
  alertsOfReport,
  gotOnByHand,
  keepsPutInBack,
  lessLineTakenBack,
  lineHiddenSince,
  pinnedEver,
} from './lib/reportAccess';
import { canSeePutIn, getViewableReport } from './lib/reportVisibility';
import { signedOut } from './lib/signedIn';
import { literals } from './lib/validators';
import { syncWithdrawal } from './lib/withdrawals';
import { type ChainPage, type ChainPageResult, runChainTick } from './retentionChain';

/**
 * Recompute one alert from its full vote set and persist the result. Returns the new row.
 * `authorsWordCounts: false` derives it as if no one had posted it, so the author's standing "it's
 * open" does not settle it (see `vote`).
 */
async function recomputeAlert(
  ctx: MutationCtx,
  alert: Doc<'accessAlerts'>,
  authorsWordCounts = true,
): Promise<Doc<'accessAlerts'>> {
  const rows = await ctx.db
    .query('accessAlertVotes')
    .withIndex('by_alert', (q) => q.eq('accessAlertId', alert._id))
    .collect();
  const votes: AccessAlertVote[] = rows.map((r) => ({
    userId: r.userId,
    verdict: r.verdict,
    observedAt: r.observedAt,
  }));
  const { createdByUserId: _, ...anonymous } = alert;
  const next = deriveAccessAlertLifecycle(
    authorsWordCounts ? alert : anonymous,
    votes,
    seasonEndMs(alert.season),
  );
  await ctx.db.patch(alert._id, {
    status: next.status,
    expiresAt: next.expiresAt,
    confirmCount: next.confirmCount,
    denyCount: next.denyCount,
    lastConfirmedAt: next.lastConfirmedAt,
  });
  return (await ctx.db.get(alert._id)) as Doc<'accessAlerts'>;
}

/**
 * Is a note filed after its report the line about a spot its author placed by hand? An app from before they said
 * is taken to mean the spot where the report has one. So is a note that waited while the report was edited: what
 * it's about may be off the report since.
 */
const filedNoteIsOfSpot = (
  report: Doc<'reports'>,
  note: string | undefined,
  about: AccessNoteAbout | undefined,
): boolean =>
  noteIsOfSpot(note, about, {
    lines: [report.gettingOnNote],
    unsaid: gotOnByHand(report) || report.editedAt !== undefined,
  });

/**
 * Post an access alert on a put-in or a parking area — a blocker from the access layer, or a
 * condition from the report sheet (A10 / D197): the same row, so a plank and a locked gate decay
 * and corroborate the same way, and only `blockedIds` tells them apart.
 *
 * Rides **D57's existing posting permission** rather than inventing one — the same call D88 made for
 * access photos, and for the same reason: a permission that is always equal to another permission is
 * one that will drift out of sync and confuse somebody in a year. Minors are read-only (Phase 03).
 */
export const create = mutation({
  args: {
    targetType: literals(ACCESS_ALERT_TARGETS),
    putInId: v.optional(v.id('putIns')),
    parkingAreaId: v.optional(v.id('parkingAreas')),
    reason: literals(ACCESS_REASONS),
    note: v.optional(v.string()),
    /** With a report: what the note is about (D746). Absent from an app from before this was asked. */
    noteAbout: v.optional(literals(ACCESS_NOTE_ABOUT)),
    observedAt: v.optional(v.number()),
    /** The author's own Report this was filed from (A10 §7.2) — provenance the reader can see. */
    reportId: v.optional(v.id('reports')),
    /** The offline queue's dedup key (A10 §9.1): a replayed flush returns the same row. */
    idempotencyKey: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<Id<'accessAlerts'>> => {
    const profile = await requireContributor(ctx);
    const now = Date.now();

    // The retry key is capped before it is looked up: the apps send a UUID, so a longer one is a bug
    // or an abuse, and an uncapped one made every read of this table charge a whole document.
    const keyTooLong = tooLongMessage(
      'The retry key',
      args.idempotencyKey,
      IDEMPOTENCY_KEY_MAX_CHARS,
    );
    if (keyTooLong !== null) throw new ConvexError(keyTooLong);

    // A replayed flush returns the row it already filed (the `reports.create` rule, D30): a claim
    // that corroborates itself is exactly the shape the vote counts exist to prevent. Author-scoped.
    if (args.idempotencyKey !== undefined) {
      const existing = await ctx.db
        .query('accessAlerts')
        .withIndex('by_idempotency_key', (q) => q.eq('idempotencyKey', args.idempotencyKey))
        .unique();
      if (existing) {
        if (existing.createdByUserId !== profile._id)
          throw new ConvexError('Idempotency key conflict');
        return existing._id;
      }
    }

    if (isMinor(profile.dateOfBirth, now)) {
      throw new ConvexError('Users under 18 cannot post access alerts');
    }

    // Provenance is the author's own Report, on the body the alert is about (checked below once the
    // target resolves) — never someone else's skate lent to a claim.
    const report = args.reportId !== undefined ? await ctx.db.get(args.reportId) : null;
    if (args.reportId !== undefined && report?.authorId !== profile._id) {
      throw new ConvexError('Not your report');
    }

    // ⚠ **The off-target id is refused, not ignored** (PR #43 review, security).
    //
    // `targetType` selects which id is *validated*, and persisting the other one unchecked is the
    // whole exploit: an alert filed as `put_in` against a launch you can see, carrying the
    // `parkingAreaId` of a lot on a lake you have never been to, is reachable from that lake through
    // `loadLiveAlertsForBody`'s independent by-parking-area range. A contributor could publish
    // "gate locked" on any lake in the corpus, attributed to nothing that lake can name.
    //
    // Refused rather than silently dropped, because a client sending both is confused about what it
    // is claiming and should hear so. The insert below then writes **only** the field `targetType`
    // names, so the row cannot contradict itself even if this check is ever loosened.
    if (args.targetType === 'put_in' && args.parkingAreaId !== undefined) {
      throw new ConvexError('A put-in alert cannot also name a parking area');
    }
    if (args.targetType === 'parking_area' && args.putInId !== undefined) {
      throw new ConvexError('A parking-area alert cannot also name a put-in');
    }

    // Resolve the target and, with it, the body. `waterBodyId` is denormalized onto the row so the
    // per-lake read is one index range rather than a fan-out over every access point on the body.
    let waterBodyId: Id<'waterBodies'>;
    if (args.targetType === 'put_in') {
      if (!args.putInId) throw new ConvexError('A put-in is required');
      const putIn = await ctx.db.get(args.putInId);
      if (putIn?.status !== 'visible') throw new ConvexError('Put-in not found');
      waterBodyId = putIn.waterBodyId;
    } else {
      if (!args.parkingAreaId) throw new ConvexError('A parking area is required');
      const lot = await ctx.db.get(args.parkingAreaId);
      if (lot?.status !== 'visible') throw new ConvexError('Parking area not found');
      // A lot can serve several bodies (D72 amendment). The alert is about the *lot*, so it is filed
      // against one body for the read path and shown on every body the lot serves — picking the
      // first association rather than fanning out a row per body, which would make one locked gate
      // look like three.
      const link = await ctx.db
        .query('parkingAreaBodies')
        .withIndex('by_parking_area', (q) =>
          q.eq('parkingAreaId', args.parkingAreaId as Id<'parkingAreas'>),
        )
        .first();
      if (!link) throw new ConvexError('This parking area is not associated with any water body');
      // One from a report is filed against the report's lake when the lot serves it: the first lake is
      // often another one, and refusing over that lost what the skater found at a shared lot.
      waterBodyId =
        report && (await lotServesBody(ctx, args.parkingAreaId, report.waterBodyId))
          ? report.waterBodyId
          : link.waterBodyId;
    }

    if (report && report.waterBodyId !== waterBodyId) {
      throw new ConvexError('That report is about another water body');
    }

    const given = args.note?.trim().slice(0, ACCESS_ALERT_NOTE_MAX_CHARS) || undefined;
    const noteOfSpot = report !== null && filedNoteIsOfSpot(report, given, args.noteAbout);
    // What a report that hides its launch says of the spot isn't said on the lake's page (D746): it stays on the
    // report. Nor is it once an edit has taken that spot off, which this was waiting to be sent through.
    const spotGone =
      args.noteAbout === 'spot' && report?.editedAt !== undefined && !gotOnByHand(report);
    const kept = noteOfSpot && (spotGone || keepsPutInBack(report));
    if (kept && !spotGone && report.gettingOnNote === undefined)
      await ctx.db.patch(report._id, { gettingOnNote: given });
    const note = kept ? undefined : given;
    // All there was to file, and it's where it belongs, so nothing is refused. There's no row to name: only a note
    // sent after its report comes here, from the apps' queue, which doesn't read the answer.
    if (kept && accessReasonNeedsNote(args.reason)) return null as unknown as Id<'accessAlerts'>;
    if (note === undefined && accessReasonNeedsNote(args.reason))
      throw new ConvexError(ACCESS_NOTE_NEEDED);
    // Clamped rather than trusted: a future timestamp is device skew, or a client trying to freeze an
    // alert as permanently fresh.
    const at = Math.min(args.observedAt ?? now, now);
    const season = seasonOf(at);

    return ctx.db.insert('accessAlerts', {
      targetType: args.targetType,
      // Only the field `targetType` names — the row is incapable of carrying a second target.
      ...(args.targetType === 'put_in'
        ? { putInId: args.putInId }
        : { parkingAreaId: args.parkingAreaId }),
      waterBodyId,
      reason: args.reason,
      kind: accessAlertKindOf(args.reason),
      note,
      ...(noteOfSpot && !kept ? { noteOfSpot: true as const } : {}),
      createdByUserId: profile._id,
      ...(report ? { reportId: report._id, dayOnly: keepsPutInBack(report) } : {}),
      ...(args.idempotencyKey !== undefined ? { idempotencyKey: args.idempotencyKey } : {}),
      createdAt: at,
      season,
      expiresAt: accessAlertExpiryFor(at, seasonEndMs(season)),
      status: 'active',
      confirmCount: 0,
      denyCount: 0,
    });
  },
});

/**
 * "Still blocked" / "it's open" — the confirm-deny half, reusing Phase 09a's shape.
 *
 * **One vote row per user per alert**, so a queued confirmation replayed on flush updates the same row
 * and re-derives the same counts. A lost ack can never double-count toward resolution, which is the
 * offline-path twin of the same-account abuse the distinct-user derivation prevents.
 */
export const vote = mutation({
  args: {
    accessAlertId: v.id('accessAlerts'),
    verdict: literals(ACCESS_ALERT_VERDICTS),
    observedAt: v.optional(v.number()),
  },
  handler: async (ctx, { accessAlertId, verdict, observedAt }): Promise<AccessAlertView> => {
    const profile = await requireContributor(ctx);
    const now = Date.now();
    if (isMinor(profile.dateOfBirth, now)) {
      throw new ConvexError('Users under 18 cannot vote on access alerts');
    }
    const alert = await ctx.db.get(accessAlertId);
    // Nor is one that was only its report's line, to somebody the line isn't told to, or once it's told to nobody.
    if (
      !alert ||
      (!canSeeHidden(profile, alert) && (await atHiddenPlace(ctx, alert, launchNamesRead()))) ||
      (await lessHiddenLines(ctx, lessLineTakenBack(alert))).length === 0
    )
      throw new ConvexError('Access alert not found');
    if (alert.status === 'retracted') {
      throw new ConvexError('This alert is no longer open to votes');
    }

    const at = Math.min(observedAt ?? now, now);
    const existing = await ctx.db
      .query('accessAlertVotes')
      .withIndex('by_alert_user', (q) =>
        q.eq('accessAlertId', accessAlertId).eq('userId', profile._id),
      )
      .unique();
    if (existing) {
      // `observedAt` stays monotonic so a late-arriving offline replay cannot drag an observation
      // backward — the same rule `hazardConfirmations` applies to `createdAt`.
      await ctx.db.patch(existing._id, { verdict, observedAt: Math.max(existing.observedAt, at) });
    } else {
      await ctx.db.insert('accessAlertVotes', {
        accessAlertId,
        userId: profile._id,
        verdict,
        observedAt: at,
        createdAt: now,
      });
    }

    // On a pinned alert the author's word counts only when it is the author voting now: an "it's
    // open" they said before a moderator pinned it — or pinned it again after they released it — is
    // not a word about that pin, and must not release it the next time anyone else votes.
    const authorsTurn = alert.status !== 'official' || alert.createdByUserId === profile._id;
    const next = await recomputeAlert(ctx, alert, authorsTurn);
    // The author's own "it's open" releases a moderator's pin (founder ruling, 2026-11-13): the
    // reporter saw it plowed. The release is on the record, so the moderator who pinned it sees it
    // and can pin it again if it still stands.
    if (alert.status === 'official' && next.status === 'resolved') {
      await ctx.db.patch(accessAlertId, { pinnedByUserId: undefined });
      await writeAudit(ctx, {
        actorId: profile._id,
        action: 'author_resolve_access_alert',
        targetType: 'accessAlert',
        targetId: accessAlertId,
        reason: 'The person who reported it said it has cleared, which released the pin',
        metadata: {
          waterBodyId: alert.waterBodyId,
          alertReason: alert.reason,
          prev: { status: alert.status, pinnedByUserId: alert.pinnedByUserId ?? null },
        },
        createdAt: now,
      });
      return viewOf(ctx, (await ctx.db.get(accessAlertId)) as Doc<'accessAlerts'>);
    }
    return viewOf(ctx, next);
  },
});

/**
 * How much of an alert's history is read for a pin: up to 200 rows, newest first, and no more than
 * this many bytes of them **as they actually weigh** (`maximumBytesRead`) — so a moderator's uncapped
 * reason can't carry the read past the transaction limit, while the handful of sentence-sized rows a
 * real alert carries are always read whole. The read stops after the row that crosses it (one more
 * document at most), beside the retraction's own reads: the caller's profile, the alert, its hold.
 */
const PIN_HISTORY_ROWS = 200;
const PIN_HISTORY_BYTES = 6 * DOC_MAX;

/**
 * Whether a moderator ever pinned this alert, and the pin was not undone (an undo is "I didn't mean
 * to"). Read from the history, newest first and bounded; a history the read could not finish is
 * `'unknown'` — never "never pinned" — and the retraction is refused, saying so.
 */
async function everPinned(
  ctx: QueryCtx,
  accessAlertId: Id<'accessAlerts'>,
): Promise<boolean | 'unknown'> {
  const page = await ctx.db
    .query('moderationActions')
    .withIndex('by_target', (q) => q.eq('targetType', 'accessAlert').eq('targetId', accessAlertId))
    .order('desc')
    .paginate({ cursor: null, numItems: PIN_HISTORY_ROWS, maximumBytesRead: PIN_HISTORY_BYTES });
  const rows = page.page;
  const undone = new Set(rows.flatMap((r) => (r.undoesActionId ? [r.undoesActionId] : [])));
  if (rows.some((r) => r.action === 'pin_access_alert' && !undone.has(r._id))) return true;
  return page.isDone ? false : 'unknown';
}

/**
 * A moderator's retraction recorded on an alert its author already retracted (D248): an audit row
 * naming the person and a standing `retracted` verdict, kept as evidence of a pattern of bad claims
 * and holding the alert from erasure until a moderator overturns it. The alert itself stays exactly
 * as its author left it. Written by `retract` (a moderator's second retraction, with a reason) and by
 * the record sheet's Keep on the record (`moderation.keepOnRecord`).
 */
export async function recordAlertVerdict(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  alert: Doc<'accessAlerts'>,
  reason: string,
  now: number,
  { keep = false }: { keep?: boolean } = {},
): Promise<Id<'moderationActions'>> {
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'retract_access_alert',
    targetType: 'accessAlert',
    targetId: alert._id,
    reason,
    metadata: {
      waterBodyId: alert.waterBodyId,
      alertReason: alert.reason,
      onAuthorWithdrawn: true,
      ...(keep ? { keptOnRecord: true } : {}),
      // Whose record the verdict is on, kept with the action: an alert its author retracted leaves no
      // row of their own, so a rebuild after its erasure can still name them (D248).
      subjectUserId: alert.createdByUserId,
    },
    createdAt: now,
  });
  await recordVerdict(ctx, {
    subjectUserId: alert.createdByUserId,
    targetType: 'accessAlert',
    targetId: alert._id,
    actionId,
    kind: 'retracted',
    at: now,
  });
  return actionId;
}

/**
 * "This never existed" — D65's verdict, applied to access.
 *
 * Distinct from letting it expire, and the distinction is the point: **expiry says the claim stopped
 * being true; retraction says it never was.** A skater who drops an alert on the wrong lot should be
 * able to take it back rather than watch a wrong claim decay over thirty days, and A05b made exactly
 * that argument for hazards.
 *
 * The author may retract their own; a moderator may retract anyone's. Never a delete at the time —
 * the row is the record that something was claimed and withdrawn. **An author's retraction is kept 30
 * days, then erased** (D248), and longer only while held: an open flag on it, or a moderator's
 * retraction recorded on the withdrawn alert (below), which keeps it as evidence of a pattern of bad
 * claims until a moderator overturns it. A moderator's retraction of a live alert is kept.
 *
 * **The author's retraction is a withdrawal until the claim is acted on** (D248): only a live
 * community claim (`active`). A moderator's pin is the claim acted on, so it is refused after one; a
 * resolved, expired or already retracted alert has nothing left to retract. "It's over" is a
 * different statement from "it never was", and that one is always the author's: their own `open`
 * vote resolves the alert, pinned or not. A moderator's own retraction is a moderator's verdict and
 * is unchanged. The author's retraction is final and starts the 30-day erasure clock; a retracted
 * alert reads exactly as before — it leaves every live read, and nothing says the way is clear.
 * A moderator retracting an alert its author already retracted, with a reason, records a verdict on
 * it instead of moving it (`contentVerdicts`, kind `retracted`): the row stays as its author left it.
 */
export const retract = mutation({
  args: { accessAlertId: v.id('accessAlerts'), reason: v.optional(v.string()) },
  handler: async (ctx, { accessAlertId, reason }) => {
    const profile = await requireContributor(ctx);
    const alert = await ctx.db.get(accessAlertId);
    if (!alert) throw new ConvexError('Access alert not found');

    const isAuthor = alert.createdByUserId === profile._id;
    // Another person's alert is retracted by the alert lever (D217), as a pin is — never by a bare
    // role check beside it.
    const holdsLever = hasCapability(profile, 'access.alert');
    if (!isAuthor && !holdsLever) {
      throw new ConvexError('Only the author or a moderator can retract an alert');
    }
    if (alert.status === 'retracted') {
      // A moderator's word on an alert its author already retracted is a verdict kept as evidence —
      // a pattern of bad claims — and it holds the alert from erasure until a moderator overturns it
      // (founder call, 2026-11-13). The row stays exactly as its author left it: a second retraction
      // must never turn the author's final withdrawal into a moderator's (and so a pinnable) one.
      // A verdict takes a reason, as every verdict does: a bare retract (the lake page's button,
      // which sends none) that lands just after the author's own is not a decision about them.
      const verdictReason = reason?.trim() ?? '';
      // Who retracted it, not whether it has a time yet: a retraction from before `retractedAt`
      // existed is the author's all the same (the clocks backfill gives it its time).
      const authorWithdrew = authorRetracted(alert);
      // A retraction already held as evidence changes nothing: nothing more is written (D270), as
      // this write answers a retraction already made. The verdicts are read last, only where they
      // can change the answer.
      if (
        holdsLever &&
        !isAuthor &&
        authorWithdrew &&
        verdictReason.length > 0 &&
        (await standingVerdictsOn(ctx, 'accessAlert', accessAlertId)).length === 0
      ) {
        await recordAlertVerdict(ctx, profile, alert, verdictReason, Date.now());
      }
      // The author again, on a retraction from before `retractedAt` existed: it has no clock to
      // run, so it gets one now — never in the past.
      if (isAuthor && authorWithdrew && alert.retractedAt === undefined) {
        const now = Date.now();
        await ctx.db.patch(accessAlertId, { retractedAt: now });
        await refreshEraseClock(ctx, 'accessAlert', accessAlertId, now);
        // With a time it is on their record's Deleted list (`lib/withdrawals`).
        await syncWithdrawal(ctx, 'accessAlert', accessAlertId, { ...alert, retractedAt: now });
      }
      // Anything else: nothing left to retract.
      return;
    }
    // A moderator's retraction of someone else's alert is a decision on the claim, audited with what
    // it replaced, so its undo puts the alert back (B01-5).
    if (!isAuthor) {
      await retractAlertImpl(ctx, profile, {
        accessAlertId,
        reason: reason ?? 'Retracted an access alert',
      });
      return;
    }
    // On their own alert a moderator is its author, and takes back what they posted by the author's
    // rule — a pin someone else made of it is a shared record (D248) — so the clock and the record
    // never disagree about whose withdrawal it was.
    // The history is read only where it can change the answer: a live community claim.
    const pinnedOnce = alert.status === 'active' ? await everPinned(ctx, alert._id) : false;
    if (pinnedOnce === 'unknown') throw new ConvexError(RETRACT_REFUSALS.historyTooLong);
    const rule = alertRetractionByAuthor(alert.status, pinnedOnce);
    if (rule === 'already') return;
    if (rule !== 'retract') throw new ConvexError(RETRACT_REFUSALS[rule]);
    await applyRetraction(ctx, alert, profile._id, Date.now());
  },
});

/** What a moderator's retraction replaced, so its undo puts the alert back exactly (B01-5). */
export interface AlertRetractionPrev {
  status: Exclude<Doc<'accessAlerts'>['status'], 'retracted'>;
  expiresAt: number | null;
  pinnedByUserId: Id<'profiles'> | null;
}

/** A retraction of an alert that is already retracted: nothing would change (D270). */
export const ALERT_ALREADY_RETRACTED = 'This alert has already been retracted.';

/**
 * **A moderator's retraction of someone else's alert** (`access.alert`): "this never was" on a claim,
 * their decision on it rather than the author's withdrawal — so no erasure clock and not on the
 * author's Deleted list. The audit row records the alert's `prev` (`status`, `expiresAt`,
 * `pinnedByUserId`), so its undo (`unretract_access_alert`) puts the alert back as it stood. Shared by
 * `retract`, the Inbox's `alertVerdict` and the undo of an unretraction. Refuses a retraction of the
 * moderator's own alert (D269: theirs to take back as its author) and of one already retracted.
 */
export async function retractAlertImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { accessAlertId, reason }: { accessAlertId: Id<'accessAlerts'>; reason: string },
): Promise<Id<'moderationActions'>> {
  const alert = await ctx.db.get(accessAlertId);
  if (!alert) throw new ConvexError('Access alert not found');
  const own = ownContentRefusal(actor, alert.createdByUserId);
  if (own !== null) throw new ConvexError(own);
  if (alert.status === 'retracted') throw new ConvexError(ALERT_ALREADY_RETRACTED);
  const prev: AlertRetractionPrev = {
    status: alert.status,
    expiresAt: alert.expiresAt ?? null,
    pinnedByUserId: alert.pinnedByUserId ?? null,
  };
  const now = Date.now();
  await applyRetraction(ctx, alert, actor._id, now);
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: 'retract_access_alert',
    targetType: 'accessAlert',
    targetId: accessAlertId,
    reason,
    metadata: { waterBodyId: alert.waterBodyId, alertReason: alert.reason, prev },
    createdAt: now,
  });
  // Its author hears that a live alert of theirs was taken down (D285) — never the reason, which is
  // audit-facing — held at the flush to this row, so an undo inside the window drops it. A claim
  // already over (expired, resolved) was live for nobody, so its retraction tells no one — "live" as
  // every read decides it (`accessAlertIsLive`): an `active` row past its `expiresAt` that the sweep
  // hasn't reached yet is over too, whatever its stored status still says.
  if (accessAlertIsLive(alert, now)) {
    await enqueueModeratorDecision(ctx, {
      recipientId: alert.createdByUserId,
      deciderId: actor._id,
      trigger: { kind: 'alert_retracted', accessAlertId, actionId },
      now,
    });
  }
  return actionId;
}

/**
 * Why a moderator's retraction can't be put back now, or `null` — read from the alert as it stands,
 * for the undo's offer and its write alike (one rule). Its author can't have moved it since (a
 * retracted alert takes no votes and no author retraction), but a later retraction by another hand,
 * an erasure, or a claim that would have lapsed by now all say no.
 */
export function unretractRefusal(
  alert: Doc<'accessAlerts'> | null,
  row: { actorId?: Id<'profiles'> },
  prev: AlertRetractionPrev,
  now: number,
): string | null {
  if (!alert) return 'The alert no longer exists.';
  if (alert.status !== 'retracted' || alert.retractedByUserId !== row.actorId) {
    return 'The alert has changed since this retraction, so it can’t be put back.';
  }
  if (prev.status === 'active' && prev.expiresAt !== null && prev.expiresAt <= now) {
    return 'It would have expired by now; putting it back would show a lapsed claim on the map.';
  }
  return null;
}

/**
 * **The undo of a moderator's retraction** (`unretract_access_alert`, B01-5): the alert back to the
 * `prev` its retraction recorded — its status, its expiry, its pin — with the retraction's stamps
 * cleared and its clock and Deleted-list place re-derived. Refused as {@link unretractRefusal} says;
 * the alert's own author can't be the one putting it back (D269). The row records what it cleared, so
 * its own undo retracts again.
 */
export async function unretractAlertImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    accessAlertId,
    retractedBy,
    prev,
    reason,
  }: {
    accessAlertId: Id<'accessAlerts'>;
    /** Who made the retraction being put back (its row's actor). */
    retractedBy: Id<'profiles'> | undefined;
    prev: AlertRetractionPrev;
    reason: string;
  },
): Promise<Id<'moderationActions'>> {
  const alert = await ctx.db.get(accessAlertId);
  const own = alert ? ownContentRefusal(actor, alert.createdByUserId) : null;
  if (own !== null) throw new ConvexError(own);
  const now = Date.now();
  const why = unretractRefusal(alert, { actorId: retractedBy }, prev, now);
  if (why !== null || !alert) throw new ConvexError(why ?? 'The alert no longer exists.');
  const report = alert.reportId === undefined ? null : await ctx.db.get(alert.reportId);
  const restored = {
    status: prev.status,
    expiresAt: prev.expiresAt ?? undefined,
    pinnedByUserId: prev.pinnedByUserId ?? undefined,
    retractedByUserId: undefined,
    retractedAt: undefined,
    // Its report may have been edited to keep the launch back while this was down, where no edit reaches.
    ...(report !== null ? { dayOnly: keepsPutInBack(report) } : {}),
    ...lineHiddenSince(alert, report),
  };
  await ctx.db.patch(accessAlertId, restored);
  await refreshClockOf(ctx, new ReadBudget(), 'accessAlert', { ...alert, ...restored }, now);
  await syncWithdrawal(ctx, 'accessAlert', accessAlertId, { ...alert, ...restored });
  return writeAudit(ctx, {
    actorId: actor._id,
    action: 'unretract_access_alert',
    targetType: 'accessAlert',
    targetId: accessAlertId,
    reason,
    metadata: {
      waterBodyId: alert.waterBodyId,
      alertReason: alert.reason,
      restored: prev,
      cleared: {
        retractedByUserId: alert.retractedByUserId ?? null,
        retractedAt: alert.retractedAt ?? null,
      },
    },
    createdAt: now,
  });
}

/**
 * Moderator: pin an alert as `official`, or release it.
 *
 * **A pinned alert never expires** (founder call, 2026-08-10) — not on the TTL and not at the season
 * boundary. It is the analogue of an `official` put-in: a named claim with an audit row behind it,
 * which is a different kind of thing from a passer-by's observation and outranks the community
 * lifecycle rather than participating in it.
 *
 * That exemption is also why `official` is a status rather than a flag: it keeps pinned rows out of
 * the expiry sweep's index range entirely, so their survival does not depend on the sweep remembering
 * to skip them.
 */
export const setOfficial = mutation({
  args: { accessAlertId: v.id('accessAlerts'), official: v.boolean(), reason: v.string() },
  handler: async (ctx, { accessAlertId, official, reason }) => {
    const actor = await requireCapability(ctx, 'access.alert');
    await setOfficialImpl(ctx, actor, { accessAlertId, official, reason });
  },
});

/** A pin of an alert already pinned: nothing would change (D270). */
export const ALERT_ALREADY_PINNED = 'This alert is already pinned.';
/** A release of an alert that isn't pinned: nothing to release (D270). */
export const ALERT_NOT_PINNED = 'This alert isn’t pinned.';

/**
 * `setOfficial`'s body — also what undoing a pin or an unpin runs (D226). The row records the alert's
 * prior `status` and `expiresAt` as `prev`, so an undo can tell whether the release it is about to
 * perform would put back what was there.
 */
export async function setOfficialImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    accessAlertId,
    official,
    reason,
  }: { accessAlertId: Id<'accessAlerts'>; official: boolean; reason: string },
): Promise<Id<'moderationActions'>> {
  const alert = await ctx.db.get(accessAlertId);
  if (!alert) throw new ConvexError('Access alert not found');
  // Pinning or releasing an alert is a decision on it, never its author's (D269).
  const own = ownContentRefusal(actor, alert.createdByUserId);
  if (own !== null) throw new ConvexError(own);
  if (reason.trim().length === 0) throw new ConvexError('A reason is required');
  // The author's retraction is final (D248): no moderator puts a withdrawn claim back up — not by
  // pinning it, and not by releasing it, which would put it back in the community lifecycle.
  if (authorRetracted(alert)) {
    throw new ConvexError(
      official
        ? 'Its author retracted this alert, so it can’t be pinned.'
        : 'Its author retracted this alert, so it can’t be released.',
    );
  }
  // A pin of a pinned alert, or a release of one that isn't pinned, changes nothing: refused, and
  // nothing is written (D270).
  if (official && alert.status === 'official') throw new ConvexError(ALERT_ALREADY_PINNED);
  if (!official && alert.status !== 'official') throw new ConvexError(ALERT_NOT_PINNED);

  if (official) {
    const report = alert.reportId === undefined ? null : await ctx.db.get(alert.reportId);
    await ctx.db.patch(accessAlertId, {
      status: 'official',
      pinnedByUserId: actor._id,
      expiresAt: undefined,
      ...lineHiddenSince(alert, report),
    });
  } else {
    // Released back into the community lifecycle, with the clock restarted from now rather than
    // from the original assertion — an alert a moderator vouched for until today is not
    // simultaneously thirty days stale.
    const now = Date.now();
    await ctx.db.patch(accessAlertId, {
      status: 'active',
      pinnedByUserId: undefined,
      expiresAt: accessAlertExpiryFor(now, seasonEndMs(alert.season)),
    });
  }

  return writeAudit(ctx, {
    actorId: actor._id,
    action: official ? 'pin_access_alert' : 'unpin_access_alert',
    targetType: 'accessAlert',
    targetId: accessAlertId,
    reason,
    metadata: {
      waterBodyId: alert.waterBodyId,
      alertReason: alert.reason,
      prev: { status: alert.status, expiresAt: alert.expiresAt ?? null },
    },
    createdAt: Date.now(),
  });
}

/** An alert as a client renders it, with the target resolved to something nameable. */
export interface AccessAlertView {
  id: Id<'accessAlerts'>;
  targetType: 'put_in' | 'parking_area';
  putInId?: Id<'putIns'>;
  parkingAreaId?: Id<'parkingAreas'>;
  reason: string;
  note?: string;
  status: string;
  official: boolean;
  /** When it was seen. With `dayOnly`, noon of that day where the lake is, and no hour to be told. */
  createdAt: number;
  /** The report it came from keeps its put-in to itself: say the day and `partOfDay`, never an hour. */
  dayOnly?: true;
  /** With `dayOnly`: the part of that day it was seen in, and the lake's own zone, which both are said in. */
  partOfDay?: PartOfDay;
  timeZone?: string;
  lastConfirmedAt?: number;
  expiresAt?: number;
  confirmCount: number;
  denyCount: number;
  /** A moderator has hidden the launch or lot it's at: whoever is reading this is its author or staff. */
  hidden?: true;
}

/** Whether a moderator has hidden the launch or lot a finding is at. `names` is the query's own. */
async function atHiddenPlace(
  ctx: QueryCtx,
  alert: Pick<Doc<'accessAlerts'>, 'putInId' | 'parkingAreaId'>,
  names: LaunchNamesRead,
): Promise<boolean> {
  if (alert.parkingAreaId !== undefined)
    return (await ctx.db.get(alert.parkingAreaId))?.status === 'hidden';
  const putIn = alert.putInId === undefined ? null : await ctx.db.get(alert.putInId);
  if (putIn === null) return false;
  if (putIn.status === 'hidden') return true;
  return (await namesOfLake(ctx, putIn.waterBodyId, names)).hides(putIn.coord);
}

/** {@link atHiddenPlace} for a whole read, which asks of each launch or lot once. */
function hiddenPlaces(ctx: QueryCtx, names: LaunchNamesRead) {
  const places = new Map<string, Promise<boolean>>();
  return (alert: Doc<'accessAlerts'>): Promise<boolean> => {
    const id = alert.parkingAreaId ?? alert.putInId ?? '';
    const held = places.get(id) ?? atHiddenPlace(ctx, alert, names);
    places.set(id, held);
    return held;
  };
}

/** Who still sees a finding at a hidden launch or lot: whoever sees a put-in kept off the map. */
const canSeeHidden = (
  viewer: Doc<'profiles'> | null,
  alert: Pick<Doc<'accessAlerts'>, 'createdByUserId'>,
): boolean => canSeePutIn(viewer, { authorId: alert.createdByUserId });

/**
 * Of these findings, the ones whoever is asking is told of: one at a launch or lot a moderator has hidden is
 * its author's and staff's to see (D770). **The one place that's decided**, for every read that hands a finding
 * to a skater. Whether the words beside a finding at a place still shown are theirs to read is another question,
 * and `lessHiddenLines` answers it first: it can leave a finding out, and the answers here go by position. Who is
 * asking is read only where something is hidden: the lake's answer is one copy for everybody until then.
 */
async function toldOf(
  ctx: QueryCtx,
  alerts: readonly Doc<'accessAlerts'>[],
  isHidden: ReturnType<typeof hiddenPlaces>,
): Promise<{ alert: Doc<'accessAlerts'>; hidden: boolean }[]> {
  const all: { alert: Doc<'accessAlerts'>; hidden: boolean }[] = [];
  for (const alert of alerts) all.push({ alert, hidden: await isHidden(alert) });
  if (!all.some(({ hidden }) => hidden)) return all;
  const viewer = await getCurrentProfile(ctx);
  return all.filter(({ alert, hidden }) => !hidden || canSeeHidden(viewer, alert));
}

/**
 * Whether a reader is told only the day of this one and the part of it: the report it was filed from keeps its put-in to
 * itself. **The one place that's decided**, for every read that hands an alert to a skater.
 */
async function dayOnlyOf(ctx: QueryCtx, alert: Doc<'accessAlerts'>): Promise<boolean> {
  if (alert.dayOnly !== undefined || alert.reportId === undefined) return alert.dayOnly === true;
  const report = await ctx.db.get(alert.reportId);
  return report !== null && keepsPutInBack(report);
}

/**
 * Alerts as anyone may be handed them. One that is told by its day has every time in it moved to noon of
 * that day by the lake's own clock, so the hour never leaves the server: only the part of the day it was in
 * does, for a skater who'd want to know. It says nothing of when it runs out, which counts from that hour.
 */
async function viewsOf(
  ctx: QueryCtx,
  alerts: readonly Doc<'accessAlerts'>[],
  waterBodyId: Id<'waterBodies'>,
): Promise<AccessAlertView[]> {
  const dayOnly = await Promise.all(alerts.map((alert) => dayOnlyOf(ctx, alert)));
  if (!dayOnly.includes(true)) return alerts.map(toView);
  const zone = await lakeClock(ctx, await ctx.db.get(waterBodyId));
  return alerts.map((alert, i) => {
    if (dayOnly[i] !== true) return toView(alert);
    const { expiresAt: _hour, lastConfirmedAt, createdAt, ...view } = toView(alert);
    return {
      ...view,
      createdAt: noonOf(createdAt, zone),
      dayOnly: true,
      partOfDay: partOfDay(createdAt, zone),
      timeZone: zone,
      ...(lastConfirmedAt !== undefined ? { lastConfirmedAt: noonOf(lastConfirmedAt, zone) } : {}),
    };
  });
}

const viewOf = async (ctx: QueryCtx, alert: Doc<'accessAlerts'>): Promise<AccessAlertView> => {
  const [held = { ...alert, note: undefined }] = await lessHiddenLines(ctx, [alert]);
  return (await viewsOf(ctx, [held], alert.waterBodyId))[0] as AccessAlertView;
};

/**
 * These alerts without a line that's its author's and staff's alone, because staff have hidden a place its report
 * names (`lineHidden`). What else was found stands, and one that was the line and nothing more isn't there. Who is
 * asking is read only where there's such a line: the lake's answer is one copy for everybody until then.
 */
async function lessHiddenLines(
  ctx: QueryCtx,
  alerts: readonly Doc<'accessAlerts'>[],
): Promise<Doc<'accessAlerts'>[]> {
  const shown: Doc<'accessAlerts'>[] = [];
  /** The report of each line, where it's kept: a report says one line beside all it found. */
  const kept = new Map<Id<'reports'>, Doc<'reports'> | null>();
  let viewer: Doc<'profiles'> | null | undefined;
  for (const alert of alerts) {
    const { reportId } = alert;
    if (alert.note === undefined || reportId === undefined) {
      shown.push(alert);
      continue;
    }
    let about = kept.get(reportId);
    if (about === undefined) {
      const report = await ctx.db.get(reportId);
      about = report !== null && (await lineHidden(ctx, report)) ? report : null;
      kept.set(reportId, about);
    }
    if (about === null) {
      shown.push(alert);
      continue;
    }
    viewer ??= await getCurrentProfile(ctx);
    if (canSeePutIn(viewer, about)) shown.push(alert);
    else shown.push(...lessLineTakenBack({ ...alert, lineTakenBack: true }));
  }
  return shown;
}

function toView(alert: Doc<'accessAlerts'>): AccessAlertView {
  return {
    id: alert._id,
    targetType: alert.targetType,
    putInId: alert.putInId,
    parkingAreaId: alert.parkingAreaId,
    reason: alert.reason,
    note: alert.lineTakenBack ? undefined : alert.note,
    status: alert.status,
    official: alert.status === 'official',
    createdAt: alert.createdAt,
    lastConfirmedAt: alert.lastConfirmedAt,
    expiresAt: alert.expiresAt,
    confirmCount: alert.confirmCount,
    denyCount: alert.denyCount,
  };
}

/**
 * The statuses a live alert can hold — **the only two rows either read path needs to see.**
 *
 * `expired`, `resolved` and `retracted` are settled and can never come back on their own, so reading
 * them costs the cap and buys nothing. Kept beside `accessAlertIsLive` in spirit: that function
 * decides whether a row *is* live, this one decides which rows are worth asking about.
 */
const LIVE_STATUSES = ['active', 'official'] as const;

/**
 * The two live reads — **the range is what makes the cap correct, not the filter after it.**
 *
 * Written out per index rather than parameterized: threading the index name and its leading field
 * through arguments defeats Convex's index typing and buys one `any` plus a suppression, which is a
 * poor trade for a few duplicated lines on the query this file most needs to be obviously correct.
 *
 * Three properties, and each one is a bug that shipped in an earlier draft of this function:
 *
 * 1. **The statuses are queried separately and each capped**, so a busy season of `active` rows can
 *    never crowd out a moderator's pin — the reason `official` is a status rather than a flag,
 *    applied to the read side.
 * 2. **`active` is bounded by `gt('expiresAt', now)`**, so a row the six-hourly sweep has not reached
 *    yet cannot occupy a slot it is about to be filtered out of. Status alone does not exclude a
 *    lapsed row; only the clock does.
 * 3. **Ordering is by expiry**, which is derived from `max(createdAt, lastConfirmedAt)` and is
 *    therefore a better recency than `createdAt`: a backdated observation sorts down, and a
 *    confirmation — which `createdAt` cannot see at all — moves a row up.
 *
 * The pinned read deliberately has no clock bound: a pin carries no expiry and outranks the
 * lifecycle rather than participating in it.
 */
/**
 * 4. **Blockers and conditions are capped separately, in the range** (A10-3 §7.2, the cap the
 *    A10-2 build owed). Both kinds ride the same rows, so once the sheet files conditions a lake
 *    with many live "plank needed" rows could push a live "gate locked" out of one shared window —
 *    and `blockedIds` is built from that window. The first cut took two windows over one range,
 *    each filtered to its reason set before the take; that bounded the answer but not the read —
 *    a lake of live planks was a scan to find its gate (PR #75 review). `kind` is now an index key
 *    (`accessAlerts.kind`), so each `(status, kind)` range holds only its kind and the take is the
 *    whole read. Four ranges per target, as before — not one per reason, which the lot walk below
 *    (up to `MAX_LOT_LINKS_SCANNED` lots) would multiply past a function's call budget.
 */

/**
 * The `(status, kind)` pages one live read takes — every status × every kind, because `setOfficial`
 * pins whatever row a moderator names, a condition as readily as a blocker; a page left out here is
 * a pinned row that vanishes from the lake.
 */
const LIVE_PAGES: readonly { status: (typeof LIVE_STATUSES)[number]; kind: AccessAlertKind }[] =
  LIVE_STATUSES.flatMap((status) => ACCESS_ALERT_KINDS.map((kind) => ({ status, kind })));

/** How far past a page's cap it reads for findings at launches that aren't hidden. */
const LIVE_PAGE_SCAN = 4 * MAX_ACCESS_ROWS_PER_BODY;

async function liveAlertsByBody(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  now: number,
  isHidden: ReturnType<typeof hiddenPlaces>,
): Promise<Doc<'accessAlerts'>[]> {
  const pages = await Promise.all(
    LIVE_PAGES.map(async ({ status, kind }) => {
      const read = (most: number) =>
        ctx.db
          .query('accessAlerts')
          .withIndex('by_water_body_status_kind_expires_at', (q) => {
            const scoped = q.eq('waterBodyId', waterBodyId).eq('status', status).eq('kind', kind);
            return status === 'active' ? scoped.gt('expiresAt', now) : scoped;
          })
          .order('desc')
          .take(most);
      const page = await read(MAX_ACCESS_ROWS_PER_BODY);
      if (page.length < MAX_ACCESS_ROWS_PER_BODY) return page;
      // A full page with some at a hidden launch: those take nobody else's place in it.
      const hidden = await Promise.all(page.map(isHidden));
      if (!hidden.includes(true)) return page;
      const kept: Doc<'accessAlerts'>[] = [];
      let shown = 0;
      for (const alert of await read(LIVE_PAGE_SCAN)) {
        if (!(await isHidden(alert)) && ++shown > MAX_ACCESS_ROWS_PER_BODY) break;
        kept.push(alert);
      }
      return kept;
    }),
  );
  return pages.flat();
}

async function liveAlertsByParkingArea(
  ctx: QueryCtx,
  parkingAreaId: Id<'parkingAreas'>,
  now: number,
): Promise<Doc<'accessAlerts'>[]> {
  const pages = await Promise.all(
    LIVE_PAGES.map(({ status, kind }) =>
      ctx.db
        .query('accessAlerts')
        .withIndex('by_parking_area_status_kind_expires_at', (q) => {
          const scoped = q.eq('parkingAreaId', parkingAreaId).eq('status', status).eq('kind', kind);
          return status === 'active' ? scoped.gt('expiresAt', now) : scoped;
        })
        .order('desc')
        .take(MAX_ACCESS_ROWS_PER_BODY),
    ),
  );
  return pages.flat();
}

/**
 * Whether this alert annotates this body, as `loadLiveAlertsForBody` shows it — the one rule, so the
 * viewer's own-alerts read can't name an alert the shared read hides. A lot's alert counts on every
 * body the lot still serves; a launch's only on the body its column names *and* the launch is still
 * on (the shared read reaches it through the column alone, so a moved launch's alert is nowhere).
 */
async function alertAnnotatesBody(
  ctx: QueryCtx,
  alert: Doc<'accessAlerts'>,
  waterBodyId: Id<'waterBodies'>,
): Promise<boolean> {
  if (alert.parkingAreaId !== undefined) {
    return lotServesBody(ctx, alert.parkingAreaId, waterBodyId);
  }
  if (alert.waterBodyId !== waterBodyId) return false;
  if (alert.putInId === undefined) return true;
  return (await ctx.db.get(alert.putInId))?.waterBodyId === waterBodyId;
}

/**
 * Every live alert annotating an access point on this body, as far as whoever is asking is told ({@link toldOf}).
 *
 * Liveness is re-checked here and not left to the sweep, because **the cron's schedule must never be a
 * visible behavior**: a row whose expiry passed an hour ago stops annotating the moment it passes,
 * not the moment a job next runs.
 */
export async function loadLiveAlertsForBody(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  now: number = Date.now(),
): Promise<AccessAlertView[]> {
  // Capped for the same reason the parking read is (see `MAX_ACCESS_ROWS_PER_BODY`): alerts are
  // user-generated, so "how many can one lake have" is not a number we control.
  //
  // ⚠ **The cap must bound the answer, not the history** (PR #43 review). Nothing here is ever
  // deleted — expiring flips a status — so a lake's rows accumulate across seasons, and the original
  // unqualified body index took the *oldest* page and only then filtered for liveness. Two winters
  // in, that is a page of expired rows and a locked gate nobody hears about. The range is now scoped
  // by status *and* bounded by the expiry clock, so every row it can return is already live and the
  // cap spends itself on answers. See `liveAlertsByBody`.
  const isHidden = hiddenPlaces(ctx, launchNamesRead());
  const direct = await liveAlertsByBody(ctx, waterBodyId, now, isHidden);

  // ── The shared-lot half, and it is not an optimization ────────────────────────────────────────
  //
  // An alert on a **parking area** is filed against one body — the first the lot is associated with —
  // because fanning out a row per body would make one locked gate look like three. But a trailhead lot
  // serving three ponds is the normal case here (D72 amendment), and reading only the body-scoped
  // range would warn skaters heading to *one* of them and silently fail the other two. A gate is
  // locked for everybody who parks there.
  //
  // So the lot's alerts are pulled through its associations as well, and the two sets are deduped: an
  // alert filed against this body **and** sitting on a lot linked to it appears in both.
  //
  // ⚠ **This walk is bounded by `MAX_LOT_LINKS_SCANNED`, not by the render cap**, and conflating the
  // two was a real omission: the render cap exists to stop a drawer returning 160 parking markers,
  // while every association skipped *here* is a locked gate somebody is not told about. Champlain
  // carries 160 associations, so at 64 the corpus's biggest lakes could not see a warning on their
  // own parking. The direct read above rescues an alert filed against *this* body; a shared lot's
  // alert is filed against whichever body came first, so on the other lake this walk is the only way
  // to it.
  const links = await ctx.db
    .query('parkingAreaBodies')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(MAX_LOT_LINKS_SCANNED);
  const byId = new Map<Id<'accessAlerts'>, Doc<'accessAlerts'>>();

  // ⚠ **`waterBodyId` is a denormalization, and denormalizations go stale — so the *target* decides
  // which lake an alert belongs to, and the column is only an index key.**
  //
  // The row records which body the alert was filed against at `create` time. Two ordinary things move
  // the target out from under it afterwards:
  //
  // - `setOfficialParking` deletes an association, a moderator narrowing a lot to the lakes it really
  //   serves; and
  // - `matchAndImportPutIns` re-imports a launch whose OSM coordinate moved, which can attach it to a
  //   different body entirely.
  //
  // Either way the row goes on naming a lake its target has nothing to do with, and this read would
  // go on warning that lake about a gate nobody parks at — the same "an alert on a lake it does not
  // belong to" failure as the contradictory-target hole, arrived at from the write side. Re-checking
  // costs one bounded lookup per alert on a page that is itself capped.
  //
  // What this buys is that the **wrong lake stops being warned**. It does not move the alert to the
  // right one: the read is keyed on the denormalized column, so a moved target's row is unreachable
  // from its new body until something rewrites the column. That asymmetry is the right way round —
  // silence beats a locked gate shown to people going somewhere else.
  const directHere = await Promise.all(
    direct.map((alert) => alertAnnotatesBody(ctx, alert, waterBodyId)),
  );
  direct.forEach((alert, i) => {
    if (directHere[i]) byId.set(alert._id, alert);
  });

  // Issued together rather than in sequence: they are independent indexed ranges that return nothing
  // for the overwhelming majority of lots, so the cost is round trips rather than documents.
  const lotPages = await Promise.all(
    links.map((link) => liveAlertsByParkingArea(ctx, link.parkingAreaId, now)),
  );
  for (const page of lotPages) for (const alert of page) byId.set(alert._id, alert);

  const live = [...byId.values()]
    .flatMap(lessLineTakenBack)
    .filter((r) => accessAlertIsLive(r, now))
    // What one report found was all seen at one moment, so those go by when each was filed. Left as they
    // were read, they went by their expiry, which an answer moves: the one pressed jumped to the top (D757).
    .sort((a, b) =>
      a.status !== b.status
        ? a.status === 'official'
          ? -1
          : 1
        : b.createdAt - a.createdAt || a._creationTime - b._creationTime,
    );
  const told = await toldOf(ctx, await lessHiddenLines(ctx, live), isHidden);
  const views = await viewsOf(
    ctx,
    told.map(({ alert }) => alert),
    waterBodyId,
  );
  return views.map((view, i) => (told[i]?.hidden ? { ...view, hidden: true as const } : view));
}

/** Public: live access alerts for a body. Returns `[]` for an unknown body. */
export const listForBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }): Promise<AccessAlertView[]> => {
    const body = await ctx.db.get(waterBodyId);
    if (!body) return [];
    return loadLiveAlertsForBody(ctx, waterBodyId);
  },
});

/** What one report's author found getting on: `accessAlerts.forReport`. */
export interface ReportAccessView {
  /** Each launch or lot, in the order it was filed, with what was found there. `hidden`: a moderator has hidden
   *  it since, and only the author and staff are told. */
  places: { name: string; reasons: string[]; hidden?: true }[];
  /** The author's own lines, each once: one line goes with every condition of a report. */
  notes: string[];
  /** The launch they got on at, by name. */
  gotOnAt?: { name: string | null };
  /** The lot they parked at, where `places` doesn't name it. Only that they parked there: they said
   *  nothing of what it was like. By the name its lake's page has for it; `null` for one with no name that the
   *  lake no longer lists. */
  parkedAt?: { id: Id<'parkingAreas'>; name: string | null };
  /** They keep all of this to themselves, so whoever is reading it is them or staff. */
  hidden?: true;
}

/**
 * What a report says about getting on the ice there: the launch they got on at, the conditions its author
 * picked for it or the lot (D197), and the lot they parked at when they said nothing else of it. They live on as alerts, voted on and expired under Getting there; here they are
 * part of what one person saw on one day, so an expired one, or one since cleared, still reads. A
 * retracted one was withdrawn and doesn't.
 *
 * Kept from everyone but the author and staff when the report withholds its put-in: a lot's name says
 * where it is as plainly as the pin does. So is what was found at a launch or lot a moderator has hidden since,
 * with the line written about it. `null` when there is nothing to say, or nothing to say it of.
 */
export const forReport = query({
  args: { reportId: v.id('reports') },
  handler: async (ctx, { reportId }): Promise<ReportAccessView | null> => {
    if (await signedOut(ctx)) return null;
    const report = await getViewableReport(ctx, reportId);
    if (report === null) return null;
    const sees = canSeePutIn(await getCurrentProfile(ctx), report);
    if (report.showPutIn === false && !sees) return null;
    const names = launchNamesRead();
    const found = await lessHiddenLines(ctx, await alertsOfReport(ctx, reportId));
    const told = await toldOf(ctx, found, hiddenPlaces(ctx, names));
    const alerts = told.map(({ alert }) => alert);
    const lot =
      report.parkingAreaId === undefined ||
      alerts.some((alert) => alert.parkingAreaId === report.parkingAreaId)
        ? null
        : await ctx.db.get(report.parkingAreaId);
    const parked = lot?.status === 'visible';
    const launch = report.putInId === undefined ? null : await ctx.db.get(report.putInId);
    const gotOn =
      launch?.status === 'visible' &&
      !(await (await namesOfLake(ctx, launch.waterBodyId, names)).hides(launch.coord));
    // What they wrote of a spot they placed by hand, which no alert holds (D742).
    const line =
      sees || !(await lineHidden(ctx, report)) ? report.gettingOnNote?.trim() : undefined;
    if (alerts.length === 0 && !parked && !gotOn && !line) return null;
    // A lot by the name its lake's page has for it. One the lake no longer lists goes by its own.
    const lake = (await resolveSurvivor(ctx, report.waterBodyId))?._id;
    const lots =
      lake !== undefined && (parked || alerts.some((alert) => alert.parkingAreaId !== undefined))
        ? await (await namesOfLake(ctx, lake, names)).lotNames()
        : new Map<string, string>();
    const places = new Map<string, ReportAccessView['places'][number]>();
    for (const { alert, hidden } of told) {
      const id = alert.parkingAreaId ?? alert.putInId ?? '';
      const place = places.get(id) ?? {
        name: await alertPlaceName(ctx, alert, names, lots),
        reasons: [],
        ...(hidden ? { hidden: true as const } : {}),
      };
      if (!place.reasons.includes(alert.reason)) place.reasons.push(alert.reason);
      places.set(id, place);
    }
    return {
      places: [...places.values()],
      notes: [
        ...new Set([...alerts.flatMap((alert) => alert.note ?? []), ...(line ? [line] : [])]),
      ],
      ...(gotOn ? { gotOnAt: { name: (await launchName(ctx, launch, names)) ?? null } } : {}),
      ...(parked
        ? { parkedAt: { id: lot._id, name: lots.get(lot._id) ?? (lot.name?.trim() || null) } }
        : {}),
      ...(report.showPutIn === false ? { hidden: true as const } : {}),
    };
  },
});

/**
 * What a report's author picked for its launch and lot, for them to edit: the conditions, and their line.
 * Theirs alone; anyone else gets `null`, as for a report that isn't there.
 */
export const forReportEdit = query({
  args: { reportId: v.id('reports') },
  handler: async (
    ctx,
    { reportId },
  ): Promise<{ conditions: AccessReportReason[]; note?: string; noteAbout?: 'spot' } | null> => {
    if (await signedOut(ctx)) return null;
    const report = await getViewableReport(ctx, reportId);
    const viewer = await getCurrentProfile(ctx);
    if (report === null || viewer?._id !== report.authorId) return null;
    const alerts = await alertsOfReport(ctx, reportId);
    const note = accessNoteOf(alerts);
    return {
      conditions: [...new Set(alerts.map(({ reason }) => reason).filter(isAccessReportReason))],
      ...(note !== undefined ? { note } : {}),
      ...(alerts.some((alert) => alert.noteOfSpot && alert.note === note)
        ? { noteAbout: 'spot' as const }
        : {}),
    };
  },
});

/** What a report said of getting on that is still up on its lake, and outlives the report. */
export interface AccessLeftUp {
  count: number;
  /** How many of them a moderator has stood behind, which their author can no longer take back (D248). */
  kept: number;
}

/**
 * What stays on the lake's page if the caller deletes this report, for *Delete this report?* to say. Its
 * author's alone. One at a launch or lot that is no longer up is on no page others read, so it isn't counted.
 */
export const leftByReport = query({
  args: { reportId: v.id('reports') },
  handler: async (ctx, { reportId }): Promise<AccessLeftUp | null> => {
    if (await signedOut(ctx)) return null;
    const report = await getViewableReport(ctx, reportId);
    const viewer = await getCurrentProfile(ctx);
    if (report === null || viewer?._id !== report.authorId) return null;
    const now = Date.now();
    const left: AccessLeftUp = { count: 0, kept: 0 };
    const names = launchNamesRead();
    for (const alert of await alertsOfReport(ctx, reportId)) {
      if (!accessAlertIsLive(alert, now)) continue;
      const placeId = alert.parkingAreaId ?? alert.putInId;
      const place = placeId === undefined ? null : await ctx.db.get(placeId);
      if (place?.status !== 'visible' || (await atHiddenPlace(ctx, alert, names))) continue;
      // Nothing but the line, and staff have hidden a place the report names: nobody else reads it there either.
      if (accessReasonNeedsNote(alert.reason) && (await lineHidden(ctx, report))) continue;
      left.count += 1;
      if (await pinnedEver(ctx, alert)) left.kept += 1;
    }
    return left;
  },
});

/** Can the caller still take this alert back? Its author's to ask, and not of one a moderator ever pinned. */
export const mayTakeBack = query({
  args: { accessAlertId: v.id('accessAlerts') },
  handler: async (ctx, { accessAlertId }): Promise<boolean> => {
    if (await signedOut(ctx)) return false;
    const alert = await ctx.db.get(accessAlertId);
    const viewer = await getCurrentProfile(ctx);
    if (alert?.status !== 'active' || viewer?._id !== alert.createdByUserId) return false;
    return !(await pinnedEver(ctx, alert));
  },
});

/** The launch or lot by name, or by what it is when it has none or a moderator has hidden it. */
async function alertPlaceName(
  ctx: QueryCtx,
  alert: Doc<'accessAlerts'>,
  names: LaunchNamesRead,
  lots: ReadonlyMap<string, string>,
): Promise<string> {
  if (alert.parkingAreaId !== undefined) {
    const lot = await ctx.db.get(alert.parkingAreaId);
    const called = lot?.status === 'visible' ? (lots.get(lot._id) ?? lot.name?.trim()) : undefined;
    return !called || called === ONE_LOT ? 'The parking lot' : called;
  }
  const putIn = alert.putInId === undefined ? null : await ctx.db.get(alert.putInId);
  if (putIn?.status !== 'visible') return 'The launch';
  return (await launchName(ctx, putIn, names)) ?? 'The launch';
}

/** What a launch is called: its own name, or where on its lake it is. */
async function launchName(
  ctx: QueryCtx,
  putIn: Doc<'putIns'>,
  names: LaunchNamesRead,
): Promise<string | undefined> {
  const body = await ctx.db.get(putIn.waterBodyId);
  return launchNameOf(ctx, putIn, body?.interiorPoint, names);
}

/**
 * How many of one person's alerts `myAlertIdsForBody` reads per live status — far past anyone's.
 * Exported for the test that files more settled alerts than this after a pin.
 */
export const MY_ALERTS_SCAN = 500;

/**
 * The viewer's own live alerts on this body — the one viewer-specific fact the access drawer needs
 * (D248): on a pinned alert its author alone keeps "It's open". Kept out of `accessForBody` and
 * `listForBody` on purpose: those are the lake page's shared reads, and reading the signed-in person
 * there would cache a copy per viewer and re-run them per viewer on every alert change. (They do only where
 * something was found at a hidden launch: `toldOf`.)
 *
 * Read by `(author, status)`, each live status capped on its own and `active` bounded by its clock
 * as the per-lake reads are, so **the cap bounds their live alerts, not their history**: settled alert
 * rows are kept (only an author's own retraction is erased, D248), and the sheet's condition chips
 * file them too, so a cap over every row they ever filed would push a pin (which never expires) out
 * behind the settled rows filed since — and a status-only range would spend it on lapsed rows the
 * sweep has not reached. Which body an alert
 * annotates is `alertAnnotatesBody`, the shared read's own rule. Signed out, or none of their own: `[]`.
 */
export const myAlertIdsForBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }): Promise<Id<'accessAlerts'>[]> => {
    const viewer = await getCurrentProfile(ctx);
    if (!viewer) return [];
    const now = Date.now();
    const pages = await Promise.all(
      LIVE_STATUSES.map((status) =>
        ctx.db
          .query('accessAlerts')
          .withIndex('by_author_status_expires_at', (q) => {
            const scoped = q.eq('createdByUserId', viewer._id).eq('status', status);
            return status === 'active' ? scoped.gt('expiresAt', now) : scoped;
          })
          .order('desc')
          .take(MY_ALERTS_SCAN),
      ),
    );
    const live = pages.flat().filter((alert) => accessAlertIsLive(alert, now));
    const here = await Promise.all(
      live.map((alert) => alertAnnotatesBody(ctx, alert, waterBodyId)),
    );
    return live.filter((_, i) => here[i]).map((alert) => alert._id);
  },
});

/**
 * Expire lapsed alerts (cron).
 *
 * The range is `eq('status', 'active').lte('expiresAt', now)` — and the equality prefix is doing real
 * work, not decoration. Convex indexes on optional fields **are not sparse**, so an absent `expiresAt`
 * sorts *first*: a bare `lte(now)` over the whole table would sweep every `official` pin, which is
 * precisely the set exempt from expiry. Leading with `status` puts them in a different prefix, so the
 * range cannot reach them at all.
 *
 * The season boundary needs no separate job: `accessAlertExpiryFor` already clamps every write to
 * `min(TTL, season end)`, so a season rollover is just a batch of alerts whose expiry has passed.
 */
export const expireLapsedAlerts = internalMutation({
  args: {
    /** Test seam: the tick's page size (at most {@link EXPIRE_ALERTS_PAGE}); passes take the full page. */
    limit: v.optional(v.number()),
  },
  handler: async (ctx, { limit }) => {
    const size = Math.min(Math.max(1, Math.floor(limit ?? EXPIRE_ALERTS_PAGE)), EXPIRE_ALERTS_PAGE);
    const { page: result, cronReport } = await runChainTick(
      ctx,
      'expire access alerts',
      (c, now) =>
        size === EXPIRE_ALERTS_PAGE
          ? chainPages['expire access alerts'](c, now)
          : expireAlertsPage(c, now, size),
    );
    return {
      expired: result.counts.expired ?? 0,
      seasonExpired: result.counts.seasonExpired ?? 0,
      ttlMs: ACCESS_ALERT_TTL_MS,
      cronReport,
    };
  },
});

/** Lapsed alerts a page expires at most; a full page continues itself (D380). */
const EXPIRE_ALERTS_PAGE = 200;

/** One page of {@link expireLapsedAlerts}, as a pass's nested transaction. */
export const expireLapsedAlertsPage = internalMutation({
  args: { now: v.number() },
  handler: (ctx, { now }): Promise<ChainPageResult> => chainPages['expire access alerts'](ctx, now),
});

/**
 * One page of the sweep: `active` alerts whose expiry has passed, oldest first, each patched to
 * `expired` (out of the `active` prefix, so the front of the range is always the next page).
 * `official` pins sit under their own prefix: the range can't reach them.
 */
async function expireAlertsPage(
  ctx: MutationCtx,
  now: number,
  size: number,
): Promise<ChainPageResult> {
  const due = await ctx.db
    .query('accessAlerts')
    .withIndex('by_status_expires_at', (q) => q.eq('status', 'active').lte('expiresAt', now))
    .take(size);
  let expired = 0;
  let seasonExpired = 0;
  const season = currentSeason(now);
  for (const alert of due) {
    await ctx.db.patch(alert._id, { status: 'expired' });
    expired++;
    // Counted apart because they mean different things operationally: a TTL expiry is one alert
    // nobody re-confirmed, and a wave of season expiries is the map being deliberately cleared.
    if (alert.season < season) seasonExpired++;
  }
  return { changed: expired, full: due.length >= size, counts: { expired, seasonExpired } };
}

/** The sweep's page, behind an object a test can spy on. */
export const chainPages = {
  'expire access alerts': (ctx: MutationCtx, now: number): Promise<ChainPageResult> =>
    expireAlertsPage(ctx, now, EXPIRE_ALERTS_PAGE),
} satisfies { 'expire access alerts': ChainPage };
