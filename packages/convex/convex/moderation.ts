/**
 * Moderation functions (D32/D37) — the minimal founder takedown path. Role-gated
 * (each gated by a capability, D217); every action writes **exactly one** `moderationActions` audit row
 * (accountability for appeals/reversals). This is the inline hide/remove/restore + flag-resolution
 * surface; the full `/admin` work queues + email alerts are Phase 07 (D37/D38).
 *
 * Moderation applies to the UGC that carries a `moderationStatus` — **reports, comments and hazards**.
 * Hiding a report also hides its comments at read time (a comment on a hidden report is unreachable —
 * see `comments.listByReport`), so no cascade write is needed. Hazards are moderated through the same
 * mutation so the Phase 07 queue has a single takedown entry point, but they carry no contribution
 * counter and their hide is a *moderation* axis kept strictly separate from the community-archival
 * lifecycle `status` (D3) — see the hazards schema note.
 */

import { disputesReview, effectiveBountyLimitOf } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id, TableNames } from './_generated/dataModel';
import {
  internalQuery,
  type MutationCtx,
  mutation,
  type QueryCtx,
  query,
} from './_generated/server';
import { recordAlertVerdict } from './accessAlerts';
import {
  type AuditReason,
  checkedReason,
  composed,
  type ModerationAction,
  type ModerationTargetType,
  typed,
  writeAudit,
  writePersonAudit,
} from './lib/audit';
import { auditRowsOn, auditTargetLabels, targetKey } from './lib/auditReads';
import { getCurrentProfile, requireCapability } from './lib/auth';
import {
  AUTHOR_DELETE_REASON,
  AUTHOR_DELETED_RESTORE,
  authorDeletedAtOf,
  authorDeletedRefusal,
} from './lib/authorDeletion';
import { photoOf } from './lib/authorView';
import { recomputeBodySummary } from './lib/bodySummary';
import {
  endVerdicts,
  heldKindOn,
  recordUndoneVerdict,
  recordVerdict,
  subjectOf,
  VERDICT_TABLE,
  type VerdictTargetType,
} from './lib/contentVerdicts';
import { bumpContributionCount, visibleDelta } from './lib/contributionCounts';
import { syncPassTasks } from './lib/corpusPass';
import { MODERATION_ACTIONS, MODERATION_STATUSES, MODERATION_TARGET_TYPES } from './lib/enums';
import { refreshClockOf, refreshEraseClock } from './lib/eraseClock';
import { closeFlag } from './lib/flagResolution';
import { flagSubject, flagSubjectOf } from './lib/flagSubject';
import { withoutHiddenGrantRows } from './lib/grantHolders';
import { resolveHazardSurvivor } from './lib/hazardMerge';
import { closeFlagsOnTakedown } from './lib/inboxFlags';
import { flagLane, flagSource, itemToDecide } from './lib/inboxItems';
import { assertInboxVerb } from './lib/inboxRules';
import { enqueueModeratorDecision, owesComments } from './lib/notificationQueue';
import { readOpenFlags } from './lib/openFlags';
import { ownContentRefusal } from './lib/ownContent';
import { sentMetadata, withoutOwnFlagRows } from './lib/ownFlags';
import {
  assertWrite,
  bountyLimitAlreadyIs,
  DISCIPLINE_REFUSALS,
  type PersonWrite,
  POSTING_PERMISSION_FIELD,
  type PostingPermission,
  reasonFor,
  rightAlreadyIs,
  sameStatusTerms,
  statusTermsOf,
} from './lib/peopleCan';
import { refreshPersonRow } from './lib/peopleRows';
import { PHOTO_PURGE_DELAY_MS, photoWithdrawnAt } from './lib/photoAccess';
import { scheduleRotation } from './lib/photoRotation';
import { refreshMovedPost, refreshPostLatestSkateEnd, refreshPostSearchText } from './lib/postSync';
import { ReadBudget } from './lib/readBudget';
import {
  ERASED_ALREADY,
  KEEP_ALREADY_HELD,
  KEEP_NOT_DELETED,
  OVERTURN_NOT_DELETED,
  OVERTURN_NOTHING_STANDING,
  POST_RESTORE_NEEDS_A_CHOICE,
  POST_UNRESTORABLE,
  recordActorRefusal,
  recordFactsOf,
  recordRefusal,
  takedownRefusal,
  UNDO_LEAVES_POST_EMPTY,
} from './lib/recordRules';
import { clearFailure } from './lib/recurringWork';
import { mirrorReportSubAreas } from './lib/reportSubAreas';
import {
  hasOwnWords,
  ownWordsOf,
  type PostWords,
  postWordsOf,
  reportLine,
} from './lib/reportWords';
import { isSeedProfile } from './lib/seedPeople';
import { signedOut } from './lib/signedIn';
import { type UndoState, undoState, undoStates } from './lib/undo';
import { literals } from './lib/validators';
import { syncWithdrawal } from './lib/withdrawals';

/** The audit action implied by a target moderation status (D37). */
const ACTION_FOR_STATUS = {
  visible: 'restore',
  hidden: 'hide',
  removed: 'remove',
} as const;

/**
 * Set a report's or comment's moderation status (D32/D37). `requireCapability('content.moderate')`; patches the
 * target and writes one `hide` / `remove` / `restore` audit row with the required reason. A no-op
 * status change (already at `status`) still records the action — the moderator asserted a decision.
 */
const MODERATION_TABLE = {
  report: 'reports',
  post: 'posts',
  comment: 'comments',
  hazard: 'hazards',
  // B01-5e (D222): a photo's moderation axis — a hide restorable indefinitely, a removal purged 30
  // days on unless restored (`photoPurge`).
  photo: 'photos',
} as const;

/** Content a moderator's verdict can be recorded on after its author withdrew it. */
type WithdrawnTarget =
  | Doc<'reports'>
  | Doc<'posts'>
  | Doc<'comments'>
  | Doc<'hazards'>
  | Doc<'photos'>;

type ModerationStatus = (typeof MODERATION_STATUSES)[number];

/** Who moved an item, why and when — what the rows a verdict's cascade writes carry with it. */
interface CascadeAudit {
  actorId: Id<'profiles'>;
  reason: string;
  now: number;
  /** The reason is a restore's default (D226): every row the restore writes says so for History. */
  reasonDefaulted?: boolean;
}

/** A cascade row's mark when its reason is the give-back's default, as the item's own row has it. */
const defaultedMark = (audit: CascadeAudit) =>
  audit.reasonDefaulted === true ? { reasonDefaulted: true } : {};

/**
 * One Report's verdict, and everything that has to move with it: the row, the author's visible
 * count, the body's map card (A06c §5 — a hidden report must leave the card, the one surface where
 * a stale number reads as a live condition), the bay join (A09 — the bay feed and the bay bounty
 * gate read the status off the join row, in-index) and the Post's sort key (A10 — over its visible
 * members). Shared by the `report` target and the Post cascade so the two can never disagree.
 */
async function applyReportStatus(
  ctx: MutationCtx,
  report: Doc<'reports'>,
  status: ModerationStatus,
  audit: CascadeAudit,
  /** A whole Post's move, which settles its lakes and its own row once at the end ({@link PostMove}). */
  move?: PostMove,
): Promise<void> {
  await ctx.db.patch(report._id, { moderationStatus: status });
  await bumpContributionCount(
    ctx,
    report.authorId,
    'reportCount',
    visibleDelta(report.moderationStatus, status),
  );
  if (move === undefined) await recomputeBodySummary(ctx, report.waterBodyId);
  else move.lakes.add(report.waterBodyId);
  await mirrorReportSubAreas(ctx, { ...report, moderationStatus: status });
  if (report.postId !== undefined) {
    // In a whole Post's move its own row moved first, so no member's move derives anything of it.
    if (move !== undefined) return;
    await refreshPostLatestSkateEnd(ctx, report.postId);
    await refreshPostSearchText(ctx, report.postId);
    await derivePostVisibility(ctx, report.postId, report._id, status, audit);
  }
}

/** {@link applyReportStatus} by a moderator's hand, which its author is told of (D689); their own isn't. */
async function moderateReport(
  ctx: MutationCtx,
  report: Doc<'reports'>,
  status: ModerationStatus,
  audit: CascadeAudit,
  move?: PostMove,
): Promise<void> {
  await applyReportStatus(ctx, report, status, audit, move);
  if (status === report.moderationStatus) return;
  // Its comments are on a page again: what their authors weren't told while it was down. Only a moderator
  // brings a report back, so an author's own removal never comes here.
  if (status === 'visible' && (await owesComments(ctx, report._id))) {
    await ctx.scheduler.runAfter(0, internal.notifications.tellOwedComments, {
      reportId: report._id,
    });
  }
  await enqueueModeratorDecision(ctx, {
    recipientId: report.authorId,
    deciderId: audit.actorId,
    trigger: {
      kind: 'content_moderated',
      at: audit.now,
      content: { type: 'report', ids: [report._id] },
    },
    // One message for what one press did to a Post's reports; a press that hid some and removed others
    // (the undo of a restore) is two, since who can still see them isn't the same.
    ...(report.postId !== undefined
      ? { targetId: status === 'removed' ? `${report.postId}:removed` : report.postId }
      : {}),
    now: audit.now,
  });
}

/**
 * **What a whole Post's move leaves to the end**: the map card of each lake it touches, and the Post's own
 * sort key and search words. Each of those reads every member, and was worked out again after each one
 * moved — so a Post of ten long Reports read a hundred, and was past Convex's read limit: its author
 * couldn't delete it, nor a moderator take it down. Settled once, when every member has moved.
 */
interface PostMove {
  postId: Id<'posts'>;
  lakes: Set<Id<'waterBodies'>>;
}

const postMove = (postId: Id<'posts'>): PostMove => ({ postId, lakes: new Set() });

async function settlePostMove(ctx: MutationCtx, { postId, lakes }: PostMove): Promise<void> {
  // Nothing moved, so nothing follows.
  if (lakes.size === 0) return;
  for (const lake of lakes) await recomputeBodySummary(ctx, lake);
  await refreshMovedPost(ctx, postId);
}

/**
 * "Zero visible Reports ⇒ the Post is not shown" (A10 §2.4), kept as a **stored** fact rather than
 * derived at read time, so the feed's moderation gate stays in the index (the `isDone: false`
 * lesson: a filter after `paginate` can hand back short pages for ever). Hiding the last visible
 * member hides the Post, with an audit row naming the member (`derivedFromReportId`); restoring a
 * member of a Post that was hidden *that* way restores the Post. A Post a moderator hid on its own
 * — no derivation on its latest action — stays hidden until they restore it.
 */
async function derivePostVisibility(
  ctx: MutationCtx,
  postId: Id<'posts'>,
  reportId: Id<'reports'>,
  status: ModerationStatus,
  audit: CascadeAudit,
): Promise<void> {
  const post = await ctx.db.get(postId);
  if (!post) return;
  if (status !== 'visible') {
    if (post.moderationStatus !== 'visible') return;
    for (const id of post.reportIds) {
      const member = await ctx.db.get(id);
      if (member && member.moderationStatus === 'visible') return;
    }
    await ctx.db.patch(postId, { moderationStatus: 'hidden' });
    await writeAudit(ctx, {
      actorId: audit.actorId,
      action: 'hide',
      targetType: 'post',
      targetId: postId,
      reason: audit.reason,
      metadata: {
        priorStatus: 'visible',
        newStatus: 'hidden',
        derivedFromReportId: reportId,
        ...defaultedMark(audit),
      },
      createdAt: audit.now,
    });
  } else if (post.moderationStatus === 'hidden') {
    const last = await ctx.db
      .query('moderationActions')
      .withIndex('by_target', (q) => q.eq('targetType', 'post').eq('targetId', postId))
      .order('desc')
      .first();
    // Down because its Reports were: hidden by the last member's hide, or put back that way by the
    // undo of a moderator's restore (`rederivedFromReportId`).
    const meta = last?.metadata as
      | { derivedFromReportId?: string; rederivedFromReportId?: string }
      | undefined;
    if (meta?.derivedFromReportId === undefined && meta?.rederivedFromReportId === undefined)
      return;
    await ctx.db.patch(postId, { moderationStatus: 'visible' });
    await writeAudit(ctx, {
      actorId: audit.actorId,
      action: 'restore',
      targetType: 'post',
      targetId: postId,
      reason: audit.reason,
      metadata: {
        priorStatus: 'hidden',
        newStatus: 'visible',
        derivedFromReportId: reportId,
        ...defaultedMark(audit),
      },
      createdAt: audit.now,
    });
  }
}

/**
 * An author taking down their own Report (A10-3, founder call 2026-09-21: people control what
 * they shared). The same `removed` status and the same moves as a moderator's remove — counter,
 * body card, bay join, Post sort key — audited as `author_delete` with the author as actor, so a
 * moderator can see what left and when. Nothing is deleted from the table (D62 keeps and redacts).
 *
 * The last member gone takes the Post with it: a Post requires a Report (D186), so a Post whose
 * every member is removed is removed too, with its own audit row naming the member that emptied it.
 */
export async function authorRemoveReport(
  ctx: MutationCtx,
  report: Doc<'reports'>,
  author: Doc<'profiles'>,
  now: number,
): Promise<void> {
  if (report.authorDeletedAt !== undefined) return;
  const audit = { actorId: author._id, reason: AUTHOR_DELETE_REASON, now };
  const priorStatus = report.moderationStatus;
  // The withdrawal is the author's whatever a moderator did first (founder ruling, 2026-11-13): a
  // Report a moderator already removed is stamped too, so overturning that verdict later can never
  // republish it. Its status, the counters and the Post are already where a removal leaves them.
  await ctx.db.patch(report._id, { authorDeletedAt: now });
  // The 30 days start now, unless a verdict or an open flag holds it (D248).
  await refreshEraseClock(ctx, 'report', report._id, now);
  // On their record's Deleted list, unless a decision holds it (`lib/withdrawals`).
  await syncWithdrawal(ctx, 'report', report._id, { ...report, authorDeletedAt: now });
  if (priorStatus === 'removed') {
    await writeAudit(ctx, {
      actorId: author._id,
      action: 'author_delete',
      targetType: 'report',
      targetId: report._id,
      reason: AUTHOR_DELETE_REASON,
      metadata: { priorStatus, newStatus: 'removed' },
      createdAt: now,
    });
    return;
  }

  // Whether this member empties its Post is decided — and the Post patched — **before** the
  // member's own status moves: `applyReportStatus` runs the derived-visibility rule, which would
  // otherwise find a Post with no visible member left, hide it, and write a `hide` row in the
  // author's name, and the takedown below would then be the Post's second row with the wrong
  // prior status. Removed first, the rule sees a Post that is not `visible` and leaves it alone.
  const post = report.postId !== undefined ? await ctx.db.get(report.postId) : null;
  let emptiesPost = post !== null && post.moderationStatus !== 'removed';
  if (post && emptiesPost) {
    for (const id of post.reportIds) {
      if (id === report._id) continue;
      const member = await ctx.db.get(id);
      if (member && member.moderationStatus !== 'removed') {
        emptiesPost = false;
        break;
      }
    }
    if (emptiesPost) await ctx.db.patch(post._id, { moderationStatus: 'removed' });
  }

  await applyReportStatus(ctx, report, 'removed', audit);
  await writeAudit(ctx, {
    actorId: author._id,
    action: 'author_delete',
    targetType: 'report',
    targetId: report._id,
    reason: AUTHOR_DELETE_REASON,
    metadata: { priorStatus, newStatus: 'removed' },
    createdAt: now,
  });
  if (post && emptiesPost) {
    await writeAudit(ctx, {
      actorId: author._id,
      action: 'author_delete',
      targetType: 'post',
      targetId: post._id,
      reason: AUTHOR_DELETE_REASON,
      metadata: {
        priorStatus: post.moderationStatus,
        newStatus: 'removed',
        derivedFromReportId: report._id,
      },
      createdAt: now,
    });
  }
}

/**
 * An author taking down their own Post: the Post and every member, each with its audit row naming
 * the cascade — the moderator's Post remove, with the author as actor. A member a moderator already
 * removed keeps its status and counters, but is withdrawn with the Post all the same (D248).
 */
export async function authorRemovePost(
  ctx: MutationCtx,
  post: Doc<'posts'>,
  author: Doc<'profiles'>,
  now: number,
): Promise<void> {
  if (post.authorDeletedAt !== undefined) return;
  const audit = { actorId: author._id, reason: AUTHOR_DELETE_REASON, now };
  const priorStatus = post.moderationStatus;
  // Everything in it is withdrawn, a member a moderator removed earlier included (founder ruling,
  // 2026-11-13): nothing inside a Post its author deleted can come back.
  await ctx.db.patch(post._id, { moderationStatus: 'removed', authorDeletedAt: now });
  // The 30 days start now for the Post and each member, unless something holds it (D248).
  await refreshEraseClock(ctx, 'post', post._id, now);
  await syncWithdrawal(ctx, 'post', post._id, {
    ...post,
    moderationStatus: 'removed',
    authorDeletedAt: now,
  });
  const move = postMove(post._id);
  for (const reportId of post.reportIds) {
    const report = await ctx.db.get(reportId);
    if (!report || report.authorDeletedAt !== undefined) continue;
    const memberPrior = report.moderationStatus;
    // The withdrawal and the clock it starts, in one write.
    const withdrawn = { ...report, authorDeletedAt: now };
    await refreshClockOf(
      ctx,
      new ReadBudget(),
      'report',
      withdrawn,
      now,
      {},
      { authorDeletedAt: now },
    );
    await syncWithdrawal(ctx, 'report', report._id, withdrawn);
    if (memberPrior !== 'removed') await applyReportStatus(ctx, report, 'removed', audit, move);
    await writeAudit(ctx, {
      actorId: author._id,
      action: 'author_delete',
      targetType: 'report',
      targetId: report._id,
      reason: AUTHOR_DELETE_REASON,
      metadata: { priorStatus: memberPrior, newStatus: 'removed', cascadedFromPostId: post._id },
      createdAt: now,
    });
  }
  await settlePostMove(ctx, move);
  await writeAudit(ctx, {
    actorId: author._id,
    action: 'author_delete',
    targetType: 'post',
    targetId: post._id,
    reason: AUTHOR_DELETE_REASON,
    metadata: { priorStatus, newStatus: 'removed' },
    createdAt: now,
  });
}

// The refusals a record lever gives are worded once, in `lib/recordRules` (the writes and the record
// sheet's `can` answer by the same rule); exported here too, where the writes and their tests read them.
export {
  ERASED_ALREADY,
  KEEP_ALREADY_HELD,
  KEEP_NOT_DELETED,
  OVERTURN_NOT_DELETED,
  OVERTURN_NOTHING_STANDING,
  POST_RESTORE_NEEDS_A_CHOICE,
  POST_UNRESTORABLE,
  UNDO_LEAVES_POST_EMPTY,
};

/** The newest audit row on a Report — the last word on it. */
function newestRowOn(ctx: QueryCtx, reportId: Id<'reports'>) {
  return ctx.db
    .query('moderationActions')
    .withIndex('by_target', (q) => q.eq('targetType', 'report').eq('targetId', reportId))
    .order('desc')
    .first();
}

/**
 * **A Report's word from its Post** — the Post's verdict moved it, and nothing of the Report's own has
 * stood since: the cascade row itself, or a record-only undo on the member that took its own decision
 * off and so put it back under its Post as it was (`backToCascade`, B01-4h). The Post's restore and its
 * undo bring back only a member whose last word this is; `null` for any other row.
 */
export interface CascadeWord {
  postId: string;
  /** When the Post's verdict moved it — its own row's time, which the Post's undo matches. */
  at: number;
  /** The cascade row itself, whose undo a chosen member's move records (`recordUndoneVerdict`). */
  rowId: Id<'moderationActions'>;
  chosen: boolean;
}

export function cascadeWordOf(row: Doc<'moderationActions'> | null): CascadeWord | null {
  if (row === null) return null;
  const meta = (row.metadata ?? {}) as {
    cascadedFromPostId?: unknown;
    chosen?: unknown;
    backToCascade?: CascadeWord;
  };
  if (typeof meta.cascadedFromPostId === 'string') {
    return {
      postId: meta.cascadedFromPostId,
      at: row.createdAt,
      rowId: row._id,
      chosen: meta.chosen === true,
    };
  }
  return meta.backToCascade ?? null;
}

/**
 * The word a record-only undo on a Report puts back (B01-4h): taking off the member's own decision —
 * the undone row's chain put one on, and this undo puts none back — returns it to whatever word stood
 * before that chain began, its Post's included. `null` when the undo puts the decision back (the
 * member's own word again), or nothing of a Post's stood before.
 */
async function cascadeWordUnder(
  ctx: MutationCtx,
  undoneId: Id<'moderationActions'>,
): Promise<CascadeWord | null> {
  const putsBack = await ctx.db
    .query('contentVerdicts')
    .withIndex('by_ended_by', (q) => q.eq('endedByActionId', undoneId))
    .first();
  if (putsBack !== null) return null;
  const undone = await ctx.db.get(undoneId);
  const root = undone?.undoRoot !== undefined ? await ctx.db.get(undone.undoRoot) : undone;
  if (!root) return null;
  const before = await ctx.db
    .query('moderationActions')
    .withIndex('by_target', (q) =>
      q
        .eq('targetType', 'report')
        .eq('targetId', root.targetId)
        .lt('_creationTime', root._creationTime),
    )
    .order('desc')
    .first();
  return cascadeWordOf(before);
}

/**
 * Withdrawn by its author: stamped `authorDeletedAt` (D248), or — a deletion from before the stamp
 * that the backfill hasn't reached — removed with the author's own `author_delete` as the last word.
 * Never restorable through a Post's restore, nor at all since D248.
 */
function isAuthorWithdrawn(report: Doc<'reports'>, last: Doc<'moderationActions'> | null): boolean {
  return (
    report.authorDeletedAt !== undefined ||
    (report.moderationStatus === 'removed' && last?.action === 'author_delete')
  );
}

/**
 * What a restore of the Post does with one member: it is `visible` already; the plain restore
 * brings it back (`returns`, the Post's own takedown took it down); a moderator may `choose` it; or
 * it was `author_deleted` and never comes back through the Post.
 */
export type PostRestoreStanding = 'visible' | 'returns' | 'choose' | 'author_deleted';

/** One member as the plan read it: the Report, the last word on it (none read when visible). */
export interface PlannedMember {
  report: Doc<'reports'>;
  last: Doc<'moderationActions'> | null;
  standing: PostRestoreStanding;
}

/** What a Post restore would do, before it does any of it. */
export interface PostRestorePlan {
  /** Every member that exists, in the Post's order, with what the restore does with it. */
  members: PlannedMember[];
  /** Members the plain restore brings back: the ones the Post's own takedown took down. */
  revive: Doc<'reports'>[];
  /** Members chosen to come back with it, validated. */
  chosen: Doc<'reports'>[];
  /** How many down members a moderator could choose: not revived, not withdrawn by their author. */
  choosable: number;
  /** How many members would be visible after the restore. */
  visibleAfter: number;
}

/**
 * How the plan reads a member and the newest row on it: from the database (the writes), or from what
 * a read already holds (the record sheet's item pane, which read them within its budget).
 */
export interface PostMemberReader {
  report(id: Id<'reports'>): Promise<Doc<'reports'> | null>;
  newest(id: Id<'reports'>): Promise<Doc<'moderationActions'> | null>;
}

/**
 * The one decision both Post writers share (founder call, 2026-11-13): which members a restore
 * brings back, and whether the Post would show any. Reads only — a refusal writes nothing. A
 * chosen id that isn't a member, isn't down, or was withdrawn by its author is refused.
 */
export async function planPostRestore(
  ctx: QueryCtx,
  post: Doc<'posts'>,
  { reviveRemoved = false, chosen = [] }: { reviveRemoved?: boolean; chosen?: Id<'reports'>[] },
  read: PostMemberReader = {
    report: (id) => ctx.db.get(id),
    newest: (id) => newestRowOn(ctx, id),
  },
): Promise<PostRestorePlan> {
  const memberIds = new Set<string>(post.reportIds);
  const chosenSet = new Set<string>(chosen);
  if (chosenSet.size !== chosen.length) throw new ConvexError('A report was chosen twice');
  for (const id of chosenSet) {
    if (!memberIds.has(id)) throw new ConvexError('A chosen report is not part of this post');
  }
  const plan: PostRestorePlan = {
    members: [],
    revive: [],
    chosen: [],
    choosable: 0,
    visibleAfter: 0,
  };
  for (const id of post.reportIds) {
    const report = await read.report(id);
    if (!report) {
      if (chosenSet.has(id)) throw new ConvexError('A chosen report no longer exists');
      continue;
    }
    if (report.moderationStatus === 'visible') {
      if (chosenSet.has(id)) throw new ConvexError('A chosen report is already visible');
      plan.members.push({ report, last: null, standing: 'visible' });
      plan.visibleAfter++;
      continue;
    }
    const last = await read.newest(report._id);
    // A member a moderator chose to bring back, then put back down by that restore's undo, is down
    // on its own decision again, though the row naming the Post is the last word on it.
    const word = cascadeWordOf(last);
    const revivable =
      report.authorDeletedAt === undefined &&
      (report.moderationStatus === 'hidden' || reviveRemoved) &&
      word?.postId === post._id &&
      !word.chosen &&
      last?.action !== 'author_delete';
    if (revivable) {
      plan.members.push({ report, last, standing: 'returns' });
      plan.revive.push(report);
      plan.visibleAfter++;
      continue;
    }
    if (isAuthorWithdrawn(report, last)) {
      if (chosenSet.has(id)) {
        throw new ConvexError("A chosen report was deleted by its author and can't be restored");
      }
      plan.members.push({ report, last, standing: 'author_deleted' });
      continue;
    }
    plan.members.push({ report, last, standing: 'choose' });
    plan.choosable++;
    if (chosenSet.has(id)) {
      plan.chosen.push(report);
      plan.visibleAfter++;
    }
  }
  return plan;
}

/** The audit reason a restore gets when the moderator gives none (a give-back asks none, D226). */
export const RESTORE_DEFAULT_REASON = 'Restored';

/**
 * What a moderation write returns (the People follow-up's pattern, H3): the item, the audit row it
 * wrote, and — only when this viewer can undo that row right now (`undoState` says available, in the
 * toast's scope) — whether the undo asks a reason; so the record sheet's restored row and the toast
 * offer Undo without a second read, and never one the undo would refuse.
 */
export type RecordWriteResult = {
  targetId: string;
  actionId: Id<'moderationActions'>;
} & ({ undoable: true; undoNeedsReason: boolean } | { undoable: false });

async function recordWriteResult(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  targetId: string,
  actionId: Id<'moderationActions'>,
): Promise<RecordWriteResult> {
  return { targetId, actionId, ...(await undoOfferAfterWrite(ctx, actor._id, actionId)) };
}

/**
 * Hide, remove or restore a report, Post, comment, hazard or photo (D32/D37, D222), `content.moderate`. A takedown
 * asks a reason; a restore is a give-back and takes one only if given (D226), else a default marked
 * `reasonDefaulted` so History can leave it out. A takedown closes the open flags on it too, as the
 * Inbox's does ({@link closeFlagsOnTakedown}), whichever page it was pressed on. Refuses through `lib/recordRules` (the record sheet's
 * `can` answers by the same rule). Returns the audit row and whether this viewer can undo it now.
 */
export const setModerationStatus = mutation({
  args: {
    targetType: literals(['report', 'post', 'comment', 'hazard', 'photo']),
    targetId: v.string(),
    status: literals(MODERATION_STATUSES),
    /** Required for a hide or removal; optional for a restore. */
    reason: v.optional(v.string()),
    /** A Post restore only: members to restore with it (founder call, 2026-11-13). */
    withReportIds: v.optional(v.array(v.id('reports'))),
  },
  handler: async (
    ctx,
    { reason: given, ...args },
  ): Promise<
    RecordWriteResult & { flagsClosed: number; flagsClosing?: true; reportsMoved?: number }
  > => {
    const actor = await requireCapability(ctx, 'content.moderate');
    const { reason, defaulted } = reasonFor(
      given,
      args.status !== 'visible',
      RESTORE_DEFAULT_REASON,
    );
    const checked = checkedReason(reason);
    const { targetId, actionId, reportsMoved } = await setContentStatus(ctx, actor, {
      ...args,
      reason: checked,
      ...(defaulted ? { reasonDefaulted: true } : {}),
    });
    const { targetType, status } = args;
    const closed =
      status === 'visible'
        ? { flagsClosed: 0 }
        : await closeFlagsOnTakedown(ctx, actor, {
            targetType,
            targetId,
            status,
            reason: checked,
            lead: actionId,
          });
    return {
      ...(await recordWriteResult(ctx, actor, targetId, actionId)),
      ...closed,
      ...(reportsMoved !== undefined ? { reportsMoved } : {}),
    };
  },
});

export type ContentTargetType = keyof typeof MODERATION_TABLE;

/** How many of a Post's Reports are up — a takedown of the Post takes those down too. */
async function membersUpOf(ctx: QueryCtx, post: Doc<'posts'>): Promise<number> {
  let up = 0;
  for (const id of post.reportIds) {
    if ((await ctx.db.get(id))?.moderationStatus === 'visible') up++;
  }
  return up;
}

/** A capability's gate that answers `null` in place of throwing: a skater page's read must not crash it. */
const orNobody = (gate: Promise<Doc<'profiles'>>): Promise<Doc<'profiles'> | null> =>
  gate.catch(() => null);

/**
 * How many Reports a takedown of a Post takes down with it, for the box that asks before one. `null`
 * for anybody but staff, and for a Post that isn't there.
 */
export const reportsUpInPost = query({
  args: { postId: v.string() },
  handler: async (ctx, args): Promise<number | null> => {
    if ((await orNobody(requireCapability(ctx, 'content.read'))) === null) return null;
    const postId = ctx.db.normalizeId('posts', args.postId);
    const post = postId === null ? null : await ctx.db.get(postId);
    return post === null ? null : membersUpOf(ctx, post);
  },
});

/** The newest decisions read for whose a takedown was. */
const TAKEDOWN_ROWS_READ = 10;

export type Takedown = {
  status: 'hidden' | 'removed';
  /** Who did it, as their own account is named; `null` when the record doesn't say. */
  by: { me: boolean; displayName: string } | null;
  /** Whose it is: their page in the console is where it can be restored. */
  authorId: Id<'profiles'>;
};

/** What staff are told of a report or a hazard that is down; `null` where its page has nothing to say. */
async function takedownOf(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  targetType: 'report' | 'hazard',
  target: Doc<'reports'> | Doc<'hazards'> | null,
): Promise<Takedown | null> {
  if (target === null || target.moderationStatus === 'visible') return null;
  const authorId = 'authorId' in target ? target.authorId : target.createdByUserId;
  if (target.authorDeletedAt !== undefined || authorId === viewer._id) return null;
  const status = target.moderationStatus;
  const rows = await ctx.db
    .query('moderationActions')
    .withIndex('by_target', (q) => q.eq('targetType', targetType).eq('targetId', target._id))
    .order('desc')
    .take(TAKEDOWN_ROWS_READ);
  // Never the row of an undo: undoing a removal puts a hidden report back to hidden, and whoever
  // pressed it isn't who hid it.
  const row = rows.find(
    (r) => r.action === ACTION_FOR_STATUS[status] && r.undoesActionId === undefined,
  );
  const actor = row?.actorId === undefined ? null : await ctx.db.get(row.actorId);
  return {
    status,
    by: actor === null ? null : { me: actor._id === viewer._id, displayName: actor.displayName },
    authorId,
  };
}

/**
 * **What the report's own page tells staff of a report a moderator took down** (D685). `reports.get`
 * answers it with nothing, staff included, so the page can't tell it from one that never was.
 * `null` — and so the same words as ever — for anybody without `content.read`, for a report that is up
 * or gone, for one its author deleted, and for the staffer who wrote it: they are told what any writer
 * is, without who did it ({@link ownReportTakedown}).
 */
export const reportTakedown = query({
  args: { reportId: v.string() },
  handler: async (ctx, args): Promise<Takedown | null> => {
    const viewer = await orNobody(requireCapability(ctx, 'content.read'));
    const reportId = ctx.db.normalizeId('reports', args.reportId);
    if (viewer === null || reportId === null) return null;
    return takedownOf(ctx, viewer, 'report', await ctx.db.get(reportId));
  },
});

/**
 * The same of a hazard, whose page `hazards.get` answers with nothing too. The staffer who marked it reads
 * what everybody does: a hazard's author isn't told of a takedown at all (D689).
 */
export const hazardTakedown = query({
  args: { hazardId: v.string() },
  handler: async (ctx, args): Promise<Takedown | null> => {
    const viewer = await orNobody(requireCapability(ctx, 'content.read'));
    const hazardId = ctx.db.normalizeId('hazards', args.hazardId);
    if (viewer === null || hazardId === null) return null;
    // A link to one folded into another is answered by the one on the map, as `hazards.get` does (D80).
    const asked = await ctx.db.get(hazardId);
    if (asked?.authorDeletedAt !== undefined || asked?.createdByUserId === viewer._id) return null;
    return takedownOf(ctx, viewer, 'hazard', await resolveHazardSurvivor(ctx, hazardId));
  },
});

/** A report a moderator took down, as its own author still has it (D689). */
export type OwnTakedown = {
  status: 'hidden' | 'removed';
  /** What they wrote, while it is hidden; `null` once it is removed, or where they wrote nothing. */
  title: string | null;
  notes: string | null;
  /**
   * What they wrote in the report's main box, which is kept for its whole post (`lib/reportWords`); absent when there is nothing, or nothing they still have.
   */
  post?: PostWords;
  lake: string | null;
  skateEndTime: number;
};

/**
 * The writer's own copy of a report a moderator hid or removed: what happened to it, and, while it is only
 * hidden, its words. Never who or why. `null` for anybody else, for one that is up, and for one they
 * deleted themselves, so a stranger's page for it says what it always did.
 */
export const ownReportTakedown = query({
  args: { reportId: v.string() },
  handler: async (ctx, args): Promise<OwnTakedown | null> => {
    if (await signedOut(ctx)) return null;
    const viewer = await getCurrentProfile(ctx);
    const reportId = ctx.db.normalizeId('reports', args.reportId);
    const report = reportId === null ? null : await ctx.db.get(reportId);
    if (viewer === null || report === null || report.authorId !== viewer._id) return null;
    const status = report.moderationStatus;
    if (status === 'visible' || report.authorDeletedAt !== undefined) return null;
    const post = report.postId === undefined ? null : await ctx.db.get(report.postId);
    const body = await ctx.db.get(report.waterBodyId);
    const hidden = status === 'hidden';
    const words = hidden && post?.moderationStatus !== 'removed' ? postWordsOf(post) : null;
    return {
      status,
      title: words?.title ?? null,
      ...(words !== null ? { post: words } : {}),
      notes: hidden ? ownWordsOf(report) : null,
      lake: body?.name ?? null,
      skateEndTime: report.skateEndTime,
    };
  },
});

/** The most of a person's own taken-down comments a report's page lists. */
const OWN_COMMENTS_LISTED = 20;

/**
 * The viewer's own comments on a report that a moderator took down (D689), newest first: the thread serves
 * them to nobody, their writer included. The words only while one is hidden. Nothing on a report that is
 * down, whose thread isn't there either.
 */
export const ownCommentTakedowns = query({
  args: { reportId: v.string() },
  handler: async (
    ctx,
    args,
  ): Promise<
    { id: Id<'comments'>; status: 'hidden' | 'removed'; body: string | null; createdAt: number }[]
  > => {
    if (await signedOut(ctx)) return [];
    const viewer = await getCurrentProfile(ctx);
    const reportId = ctx.db.normalizeId('reports', args.reportId);
    if (viewer === null || reportId === null) return [];
    if ((await ctx.db.get(reportId))?.moderationStatus !== 'visible') return [];
    const comments = await ctx.db
      .query('comments')
      .withIndex('by_report', (q) => q.eq('reportId', reportId))
      .order('desc')
      .collect();
    return comments
      .filter((c) => c.authorId === viewer._id && c.authorDeletedAt === undefined)
      .flatMap((c) =>
        c.moderationStatus === 'visible'
          ? []
          : [
              {
                id: c._id,
                status: c.moderationStatus,
                body: c.moderationStatus === 'hidden' ? c.body : null,
                createdAt: c.createdAt,
              },
            ],
      )
      .slice(0, OWN_COMMENTS_LISTED);
  },
});

/**
 * The body of {@link setModerationStatus}, callable by an undo (D226) so the restore runs the same
 * cascade the hide did — a Post brings back the reports *it* hid, and every count and card follows.
 * A Post row that lists the members it moved (`cascaded`) undoes through {@link revertPostVerdict}
 * instead; only a Post row from before that record comes back through here.
 */
export async function setContentStatus(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: {
    targetType: ContentTargetType;
    targetId: string;
    status: ModerationStatus;
    reason: string;
    /**
     * Bring back members this Post's own *removal* took down, too — set only by that removal's undo
     * (D226), and only for a removal row from before `cascaded` was recorded (a newer one undoes
     * through `revertPostVerdict`). A moderator's restore of a removed Post leaves them removed (the
     * stronger verdict); an undo puts back what the removal replaced, and without this it would
     * leave a visible Post with every Report in it gone.
     */
    reviveRemoved?: boolean;
    /**
     * Members of the Post to restore with it (founder call, 2026-11-13): a moderator's conscious
     * override of each member's own takedown, for a Post that would otherwise come back with none
     * of its Reports. Only on a Post restore; each must be a member that is down and not withdrawn
     * by its author.
     */
    withReportIds?: Id<'reports'>[];
    /** Set by an undo, to the row it undoes: an undo never chooses, so its refusals say so. */
    undoes?: Id<'moderationActions'>;
    /** The reason is the give-back's default (D226): marked on the row so History can leave it out. */
    reasonDefaulted?: boolean;
  },
): Promise<{
  targetId: Id<'reports'> | Id<'posts'> | Id<'comments'> | Id<'hazards'> | Id<'photos'>;
  actionId: Id<'moderationActions'>;
  /** A Post's only: how many of its Reports it moved. */
  reportsMoved?: number;
}> {
  {
    if (args.reason.trim().length === 0) throw new ConvexError('A reason is required');
    const defaulted = args.reasonDefaulted === true ? { reasonDefaulted: true } : {};
    const now = Date.now();

    const targetId = ctx.db.normalizeId(MODERATION_TABLE[args.targetType], args.targetId);
    if (!targetId) throw new ConvexError('Target not found');
    const target = await ctx.db.get(targetId);
    if (!target) throw new ConvexError('Target not found');

    const typedTarget = target as WithdrawnTarget;
    const priorStatus = typedTarget.moderationStatus;
    const asUndo = args.undoes !== undefined;
    if (
      args.withReportIds !== undefined &&
      (args.targetType !== 'post' || args.status !== 'visible')
    ) {
      throw new ConvexError('Reports can only be chosen when restoring a post');
    }
    // The record's one rule (`lib/recordRules`), over the item as read here — the decision standing on
    // it (the writers keep at most one) and, for a Post's takedown, how many of its Reports are up —
    // all read before anything is written. Erased is gone (D248): nothing is left to judge, and a
    // verdict on it would be a record of nothing. Author-deleted content never comes back (D248,
    // founder ruling 2026-11-13) — not by restore, not by a Post's choice, not by undo — and nothing
    // else moves it either: it stays as the deletion left it.
    // An undo puts back what its row recorded and never asks either, so it reads neither.
    const held = asUndo ? null : await heldKindOn(ctx, args.targetType, args.targetId);
    const membersUp =
      !asUndo && args.targetType === 'post' && args.status !== 'visible'
        ? await membersUpOf(ctx, target as Doc<'posts'>)
        : undefined;
    // A photo's uploader withdrawal is on its audit rows, not its document: read it, forward or undo,
    // as the reads do (`photoMembersOf`), so a withdrawn photo never comes back by either.
    const facts = recordFactsOf(
      args.targetType,
      typedTarget,
      held,
      args.targetType === 'photo'
        ? await photoMembersOf(ctx, target as Doc<'photos'>)
        : membersUp !== undefined
          ? { up: membersUp }
          : undefined,
    );
    // Never on their own content (D269) — a forward write or an undo: the lever's one rule.
    const own = recordActorRefusal(actor, facts);
    if (own !== null) throw new ConvexError(own);
    if (facts.erased) throw new ConvexError(ERASED_ALREADY);
    if (facts.authorDeleted) {
      if (asUndo) throw new ConvexError(authorDeletedRefusal(args.status, true));
      // A restore is refused (D248); a hide or remove on content its author already deleted (a flag
      // that arrives after the delete) is still the moderator's decision, and goes on the person's
      // record as evidence — the content stays exactly as the deletion left it, and the verdict holds
      // it back from erasure until a moderator overturns it — unless one of that kind already holds
      // it, when nothing would change (D270). One rule answers all three, as the sheet's levers do.
      const why =
        args.status === 'visible'
          ? recordRefusal(facts, 'restore')
          : takedownRefusal(facts, args.status);
      if (why !== null || args.status === 'visible') throw new ConvexError(why as string);
      const actionId = await recordOnWithdrawn(ctx, actor, {
        targetType: args.targetType,
        target: typedTarget,
        status: args.status,
        reason: args.reason,
        now,
      });
      return { targetId, actionId };
    }

    // A forward write asks the rule (an undo puts back what its row recorded, and refuses its own
    // way): a takedown of what a decision of that kind already holds changes nothing, so it writes
    // nothing (D270); a restore of what is up changes nothing unless a decision still stands on it,
    // which the restore ends; a Post's restore that would show none of its Reports needs a choice.
    let forwardPlan: PostRestorePlan | undefined;
    if (!asUndo) {
      if (args.status === 'visible' && args.targetType === 'post') {
        // A choice is for a Post coming back. On one that is up already, the chosen Reports would be
        // restored as the Post's, by a row whose undo has nothing to put the Post back to.
        if (args.withReportIds?.length && priorStatus === 'visible') {
          throw new ConvexError('This post is already up. Restore its reports one at a time.');
        }
        // Decided before anything is written: a Post is never stored visible with none of its
        // Reports visible (D186; founder call, 2026-11-13).
        forwardPlan = await planPostRestore(ctx, target as Doc<'posts'>, {
          ...(args.withReportIds !== undefined ? { chosen: args.withReportIds } : {}),
        });
      }
      const why =
        args.status === 'visible'
          ? recordRefusal(
              forwardPlan !== undefined ? { ...facts, post: forwardPlan } : facts,
              'restore',
            )
          : takedownRefusal(facts, args.status);
      if (why !== null) throw new ConvexError(why);
    }
    // A restore's default reason is marked on every row it writes — the members it brings back and a
    // Post it derives back up — as on its own, so History and the record sheet leave each one out.
    const audit: CascadeAudit = { actorId: actor._id, reason: args.reason, now, ...defaulted };
    // Every member a Post's verdict moved, and from what to what — on the Post's own row, so its undo
    // can put each member back to its own prior status (founder call, 2026-11-13).
    const cascaded: PostCascade[] = [];
    // A verdict on a Post that was down only because its Reports were records what it clears (the
    // true-inverse rule): the member that took it down, on the Post's newest row, so this verdict's
    // undo puts the Post back down that same way and a member restored later still brings it back.
    // Any verdict, not only a restore: a removal moves it out of that state just the same.
    let clearsDerivedFromReportId: string | undefined;
    if (args.targetType === 'post' && priorStatus === 'hidden') {
      const newest = await ctx.db
        .query('moderationActions')
        .withIndex('by_target', (q) => q.eq('targetType', 'post').eq('targetId', targetId))
        .order('desc')
        .first();
      const derived =
        newest?.metadata?.derivedFromReportId ?? newest?.metadata?.rederivedFromReportId;
      if (typeof derived === 'string') clearsDerivedFromReportId = derived;
    }
    if (args.targetType === 'report') {
      await moderateReport(ctx, target as Doc<'reports'>, args.status, audit);
    } else if (args.targetType === 'post') {
      // A Post's verdict reaches its members (A10 §2.4): hidden ⇒ every visible Report hidden, each
      // with its own audit row naming the cascade; restored ⇒ the Reports *this* hide took down come
      // back, plus any the moderator chose, so a member hidden on its own merits stays hidden unless
      // chosen. `removed` cascades the same way and is not restored by a plain Post restore — it is
      // the stronger verdict.
      const post = target as Doc<'posts'>;
      const move = postMove(post._id);
      if (args.status !== 'visible') {
        await ctx.db.patch(post._id, { moderationStatus: args.status });
        for (const reportId of post.reportIds) {
          const report = await ctx.db.get(reportId);
          if (report === null || report.moderationStatus !== 'visible') continue;
          cascaded.push(await moveMember(ctx, move, report, args.status, audit));
        }
      } else {
        // The forward restore's plan, the rule already asked of it; an undo plans its own (it may
        // revive what an old removal took down) and never chooses, so an empty one is refused.
        const plan =
          forwardPlan ??
          (await planPostRestore(ctx, post, { reviveRemoved: args.reviveRemoved === true }));
        if (plan.visibleAfter === 0) throw new ConvexError(UNDO_LEAVES_POST_EMPTY);
        await ctx.db.patch(post._id, { moderationStatus: 'visible' });
        for (const report of plan.revive) {
          cascaded.push(await moveMember(ctx, move, report, 'visible', audit));
        }
        for (const report of plan.chosen) {
          cascaded.push(await moveMember(ctx, move, report, 'visible', audit, true));
        }
      }
      await settlePostMove(ctx, move);
    } else if (args.targetType === 'photo') {
      // A photo (B01-5e, D222): a hide is restorable indefinitely; a removal's bytes go 30 days on
      // (`photoPurge`) unless a restore — or an undo back up or to hidden — clears the clock first.
      await ctx.db.patch(targetId as Id<'photos'>, {
        moderationStatus: args.status,
        moderatedAt: now,
        purgeAt: args.status === 'removed' ? now + PHOTO_PURGE_DELAY_MS : undefined,
      });
      // A move from up to down moves the bytes (the founder's call): the old address stops answering
      // once `photos.rotateBlobs` swaps in fresh copies. A move between two down states (a hide, then
      // a removal) rotates once; a restore serves the new copy and never rotates back.
      if (priorStatus === 'visible' && args.status !== 'visible') {
        await scheduleRotation(ctx, target as Doc<'photos'>);
      }
    } else {
      await ctx.db.patch(targetId, { moderationStatus: args.status });
      // Comments carry a denormalized contribution counter to keep exact; hazards do not. Note we
      // touch ONLY `moderationStatus` — the hazard's lifecycle `status` is deliberately left alone,
      // so a moderator hide is never mistakable for the community archiving a healed hazard (D3).
      if (args.targetType === 'comment') {
        const comment = target as Doc<'comments'>;
        await bumpContributionCount(
          ctx,
          comment.authorId,
          'commentCount',
          visibleDelta(priorStatus, args.status),
        );
        if (priorStatus !== args.status) {
          await enqueueModeratorDecision(ctx, {
            recipientId: comment.authorId,
            deciderId: actor._id,
            trigger: {
              kind: 'content_moderated',
              at: now,
              content: { type: 'comment', ids: [comment._id] },
            },
            now,
          });
        }
      }
      // A hidden hazard must leave the map card too (A06c §5).
      if (args.targetType === 'hazard') {
        // No library fact counts hazards: the summary only (B01-3b).
        await recomputeBodySummary(
          ctx,
          (target as Doc<'hazards'>).waterBodyId,
          undefined,
          undefined,
          false,
        );
        // Its Promotion candidates task follows, both ways (B01-7d, GR36): a restore is the only way
        // a hidden pin comes back, and the drift repair's open-task lap never revisits one that left.
        await syncPassTasks(ctx, 'candidate', [targetId]);
      }
    }

    // A record-only undo on a Report that takes its own decision off puts it back under its Post, as
    // it was: the Post's restore and undo bring it back again (B01-4h).
    const backToCascade =
      asUndo &&
      args.undoes !== undefined &&
      args.targetType === 'report' &&
      args.status !== 'visible' &&
      priorStatus === args.status
        ? await cascadeWordUnder(ctx, args.undoes)
        : null;
    const actionId = await writeAudit(ctx, {
      actorId: actor._id,
      action: ACTION_FOR_STATUS[args.status],
      targetType: args.targetType,
      targetId: args.targetId,
      reason: args.reason,
      metadata: {
        priorStatus,
        newStatus: args.status,
        // Whose record a verdict is on, kept with the action (D248): a Post a moderator removed and
        // its author then emptied Report by Report leaves no row of the author's on the Post, so
        // without it a rebuild after the Post's erasure could not name them.
        subjectUserId: subjectOf(args.targetType, typedTarget),
        ...(args.targetType === 'post' ? { cascaded } : {}),
        ...(clearsDerivedFromReportId !== undefined ? { clearsDerivedFromReportId } : {}),
        ...(backToCascade !== null ? { backToCascade } : {}),
        ...defaulted,
      },
      createdAt: now,
    });
    // The person's record (D248): a restore reverses the standing verdict, a hide or remove puts one
    // on the record, and an undo back down puts back only what the undone row ended.
    if (args.status === 'visible') {
      await endVerdicts(ctx, args.targetType, args.targetId, { actionId, at: now });
    } else {
      const entry = {
        subjectUserId: subjectOf(args.targetType, typedTarget),
        targetType: args.targetType,
        targetId: args.targetId,
        actionId,
        kind: args.status,
        at: now,
      };
      if (args.undoes !== undefined) await recordUndoneVerdict(ctx, entry, args.undoes);
      else await recordVerdict(ctx, entry);
    }
    return {
      targetId,
      actionId,
      ...(args.targetType === 'post' ? { reportsMoved: cascaded.length } : {}),
    };
  }
}

/**
 * A moderator's decision on content its author already deleted (D248): an audit row naming the
 * person, and a standing verdict that holds the content back from erasure — the content itself stays
 * exactly as the deletion left it. A hide or removal of such content (`setContentStatus`) and Keep on
 * the record (`keepOnRecord`) both write it here.
 */
async function recordOnWithdrawn(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    targetType,
    target,
    status,
    reason,
    now,
    keep = false,
  }: {
    targetType: ContentTargetType;
    target: WithdrawnTarget;
    status: 'hidden' | 'removed';
    reason: AuditReason | string;
    now: number;
    /** Kept on the record from the sheet's Deleted list (the same verdict, said so on the row). */
    keep?: boolean;
  },
): Promise<Id<'moderationActions'>> {
  const subjectUserId = subjectOf(targetType, target);
  const status_ = target.moderationStatus;
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: ACTION_FOR_STATUS[status],
    targetType,
    targetId: target._id,
    reason,
    metadata: {
      priorStatus: status_,
      newStatus: status_,
      onAuthorDeleted: true,
      ...(keep ? { keptOnRecord: true } : {}),
      // Whose record the verdict is on, kept with the action (D248: a verdict outlives its content,
      // and a rebuild after the erasure must still name them).
      subjectUserId,
    },
    createdAt: now,
  });
  await recordVerdict(ctx, {
    subjectUserId,
    targetType,
    targetId: target._id,
    actionId,
    kind: status,
    at: now,
  });
  return actionId;
}

/** One member a Post's verdict moved: the Report, the status it had, the status it was given. */
export interface PostCascade {
  id: Id<'reports'>;
  from: ModerationStatus;
  to: ModerationStatus;
  /**
   * Brought back by a moderator's choice, not by the Post's own takedown: carried through every
   * undo and redo, so when that undo puts it back down it is down on its own decision, which a
   * plain restore of the Post never revives.
   */
  chosen?: true;
}

/**
 * Move one member of a Post for the Post's verdict, or for that verdict's undo: the Report's status
 * and everything that follows it, and its own audit row naming the Post (which makes its undo the
 * Post's). Returns the entry the Post's own row records.
 *
 * A member the moderator **chose** is their own decision on it, so it moves the person's record
 * (D248): brought back, its verdict ends; put back down by the restore's undo (`undoing` is the
 * member's row that undo reverses), the verdict that choice ended is on the record again. A plain
 * cascade is the Post's verdict, not one of its own.
 */
async function moveMember(
  ctx: MutationCtx,
  move: PostMove,
  report: Doc<'reports'>,
  to: ModerationStatus,
  audit: CascadeAudit,
  chosen = false,
  undoing?: Id<'moderationActions'>,
): Promise<PostCascade> {
  const from = report.moderationStatus;
  const mark = chosen ? ({ chosen: true } as const) : {};
  await moderateReport(ctx, report, to, audit, move);
  const actionId = await writeAudit(ctx, {
    actorId: audit.actorId,
    action: ACTION_FOR_STATUS[to],
    targetType: 'report',
    targetId: report._id,
    reason: audit.reason,
    metadata: {
      priorStatus: from,
      newStatus: to,
      cascadedFromPostId: move.postId,
      subjectUserId: report.authorId,
      ...mark,
      ...defaultedMark(audit),
    },
    createdAt: audit.now,
  });
  if (chosen && to === 'visible') {
    await endVerdicts(ctx, 'report', report._id, { actionId, at: audit.now });
  } else if (chosen && undoing !== undefined && to !== 'visible') {
    await recordUndoneVerdict(
      ctx,
      {
        subjectUserId: report.authorId,
        targetType: 'report',
        targetId: report._id,
        actionId,
        kind: to,
        at: audit.now,
      },
      undoing,
    );
  }
  return { id: report._id, from, to, ...mark };
}

/**
 * The undo of a Post's verdict (D226; founder call, 2026-11-13): the Post back to the status it had,
 * and **every member the verdict moved back to its own prior status** — whatever the Post returns
 * to. Not `setContentStatus` in reverse: its cascade only ever revives members on the way to
 * visible, so removing a hidden Post and undoing it left a Report the removal took down removed,
 * with its own undo refused as "followed from the Post".
 *
 * A member is put back only while the verdict is still the last word on it — the newest row on it
 * is this verdict's cascade row (same Post, same instant) and it still has the status the verdict
 * gave it. A member a moderator has acted on since keeps that later decision. The Post's own row is
 * written last, so it is the newest on the Post, and lists the members it moved, so its undo is
 * the exact inverse again.
 */
export async function revertPostVerdict(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { row, reason }: { row: Doc<'moderationActions'>; reason: string },
): Promise<void> {
  const { priorStatus, cascaded, clearsDerivedFromReportId, rederivedFromReportId } =
    row.metadata as {
      priorStatus: ModerationStatus;
      cascaded: PostCascade[];
      /** On a verdict on a Post its Reports took down: the member that did (U1). */
      clearsDerivedFromReportId?: string;
      /** On an undo that put such a Post back down: the same member. */
      rederivedFromReportId?: string;
    };
  const postId = ctx.db.normalizeId('posts', row.targetId);
  const post = postId ? await ctx.db.get(postId) : null;
  if (!post) throw new ConvexError('Target not found');
  // A Post its author deleted stays as the deletion left it, whatever the undo would put back to.
  if (post.authorDeletedAt !== undefined) {
    throw new ConvexError(authorDeletedRefusal(priorStatus, true));
  }
  const now = Date.now();
  const audit = { actorId: actor._id, reason, now };

  // Which members go back, decided before anything is written.
  const moves: {
    report: Doc<'reports'>;
    to: ModerationStatus;
    chosen: boolean;
    undoing: Id<'moderationActions'>;
  }[] = [];
  for (const member of cascaded) {
    const report = await ctx.db.get(member.id);
    if (!report || report.moderationStatus !== member.to) continue;
    // A member its author deleted stays where the deletion left it, whatever the Post's undo does.
    if (report.authorDeletedAt !== undefined) continue;
    // Still the Post's: its cascade row the last word — or a record-only undo that put it back under
    // the Post (B01-4h) — from this verdict.
    const word = cascadeWordOf(await newestRowOn(ctx, report._id));
    if (word?.postId !== post._id || word.at !== row.createdAt) continue;
    moves.push({ report, to: member.from, chosen: member.chosen === true, undoing: word.rowId });
  }
  // An undo back to visible must leave a Report showing (D186; founder call, 2026-11-13). It never
  // chooses which — that is Restore's — so it refuses and says where the choice lives.
  if (priorStatus === 'visible') {
    const moving = new Map(moves.map((m) => [m.report._id as string, m.to]));
    let visibleAfter = 0;
    for (const id of post.reportIds) {
      const status = moving.get(id) ?? (await ctx.db.get(id))?.moderationStatus;
      if (status === 'visible') visibleAfter++;
    }
    if (visibleAfter === 0) throw new ConvexError(UNDO_LEAVES_POST_EMPTY);
  }

  // The Post first, so a member's change doesn't re-derive the Post's status from the old one.
  await ctx.db.patch(post._id, { moderationStatus: priorStatus });
  const reverted: PostCascade[] = [];
  const move = postMove(post._id);
  for (const { report, to, chosen, undoing } of moves) {
    reverted.push(await moveMember(ctx, move, report, to, audit, chosen, undoing));
  }
  await settlePostMove(ctx, move);
  const actionId = await writeAudit(ctx, {
    actorId: actor._id,
    action: ACTION_FOR_STATUS[priorStatus],
    targetType: 'post',
    targetId: post._id,
    reason,
    metadata: {
      priorStatus: post.moderationStatus,
      newStatus: priorStatus,
      subjectUserId: post.authorId,
      cascaded: reverted,
      // Undoing a restore of a Post its Reports took down puts it back down the same way, marked as
      // `derivePostVisibility` reads it, so restoring a member later brings the Post back.
      // Its own key, not `derivedFromReportId`: this row is the moderator's undo, which can itself be
      // undone and is not a Post's derived change.
      ...(priorStatus === 'hidden' && clearsDerivedFromReportId !== undefined
        ? { rederivedFromReportId: clearsDerivedFromReportId }
        : {}),
      // Undoing that undo takes the Post out of that state again, so it records what it clears as
      // the verdict did: the chain undo → redo → undo still lands on a Post a member brings back.
      ...(priorStatus !== 'hidden' && rederivedFromReportId !== undefined
        ? { clearsDerivedFromReportId: rederivedFromReportId }
        : {}),
    },
    createdAt: now,
  });
  // The undo reverses the Post's verdict, or (undoing a restore) puts back the verdict that restore
  // ended — none, for a Post that was down only because its Reports were.
  if (priorStatus === 'visible') {
    await endVerdicts(ctx, 'post', post._id, { actionId, at: now });
  } else {
    await recordUndoneVerdict(
      ctx,
      {
        subjectUserId: post.authorId,
        targetType: 'post',
        targetId: post._id,
        actionId,
        kind: priorStatus,
        at: now,
      },
      row._id,
    );
  }
}

/**
 * A Post its author emptied Report by Report (the clients delete Reports, never a whole Post): every
 * member deleted by its author, or already erased. Nothing in it can come back, so a verdict on it is
 * overturned like one on deleted content — a restore would be refused.
 */
async function everyMemberWithdrawn(ctx: QueryCtx, post: Doc<'posts'>): Promise<boolean> {
  for (const id of post.reportIds) {
    const member = await ctx.db.get(id);
    if (member && member.authorDeletedAt === undefined) return false;
  }
  return true;
}

/**
 * Overturn a verdict on content its author has since deleted (D248) — a mistake, or a successful
 * appeal. The verdict leaves the person's record; the content does not come back, and with nothing
 * else holding it, its erasure clock runs again. Content still the author's to show is reversed with
 * Restore instead.
 */
export const overturnVerdict = mutation({
  args: {
    // Only what an author can withdraw — and an alert its author retracted.
    targetType: literals(['report', 'post', 'comment', 'hazard', 'accessAlert', 'photo']),
    targetId: v.string(),
    /** Optional: a give-back takes a reason only if there is one to give (the record sheet's dialog). */
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<OverturnResult> => {
    // An alert's verdict is the alert lever's, as its retraction and pin are. Each gate is spelled
    // as a literal so the D217 guard (`capabilityGates.test.ts`) reads both.
    const actor =
      args.targetType === 'accessAlert'
        ? await requireCapability(ctx, 'access.alert')
        : await requireCapability(ctx, 'content.moderate');
    return overturnVerdictImpl(ctx, actor, args);
  },
});

type OverturnResult = {
  targetId: string;
  actionId: Id<'moderationActions'>;
  eraseAt: number | null;
};

/** {@link overturnVerdict}'s body, for a caller already let in (the record's model tests probe it). */
export async function overturnVerdictImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: { targetType: VerdictTargetType; targetId: string; reason?: string },
): Promise<OverturnResult> {
  {
    const given = args.reason?.trim() ?? '';
    const reason = given.length > 0 ? typed(given) : null;
    const targetId = ctx.db.normalizeId(VERDICT_TABLE[args.targetType], args.targetId);
    const target = targetId ? await ctx.db.get(targetId) : null;
    if (!targetId || !target) throw new ConvexError('Target not found');
    // The record's one rule (`lib/recordRules`): withdrawn — its author's stamp, an alert they
    // retracted (who retracted it, as `retract` reads it, so a verdict recorded on an alert retracted
    // before `retractedAt` existed is overturnable before the clocks backfill reaches it), or a Post
    // every Report of which they deleted — and a verdict standing on it.
    const held = await heldKindOn(ctx, args.targetType, args.targetId);
    const post =
      args.targetType === 'post' && authorDeletedAtOf(target as Doc<'posts'>) === undefined
        ? { everyWithdrawn: await everyMemberWithdrawn(ctx, target as Doc<'posts'>) }
        : args.targetType === 'photo'
          ? await photoMembersOf(ctx, target as Doc<'photos'>)
          : undefined;
    const facts = recordFactsOf(args.targetType, target as RecordDoc, held, post);
    // Their own content first (D269), then the item: the lever's one rule (`lib/recordRules`).
    const why = recordActorRefusal(actor, facts) ?? recordRefusal(facts, 'overturn');
    if (why !== null) throw new ConvexError(why);
    const now = Date.now();
    const actionId = await writeAudit(ctx, {
      actorId: actor._id,
      action: 'overturn_verdict',
      targetType: args.targetType,
      targetId: args.targetId,
      // With nothing typed, a default the row marks so History can leave it out (D226's give-back).
      reason: reason ?? composed`Overturned the decision on this ${KIND_WORD[args.targetType]}`,
      ...(reason === null ? { metadata: { reasonDefaulted: true } } : {}),
      createdAt: now,
    });
    await endVerdicts(ctx, args.targetType, args.targetId, { actionId, at: now });
    // When its words go now that nothing holds them (`lib/eraseClock`, moved by the verdict's end):
    // `null` while something else still holds it (an open flag) or its erasure is parked.
    // A photo has no erasure clock: its bytes follow the purge (`purgeAt`), so `null` here.
    const after = await ctx.db.get(targetId);
    return { targetId, actionId, eraseAt: (after as { eraseAt?: number } | null)?.eraseAt ?? null };
  }
}

/** Every document a verdict can be on (`lib/contentVerdicts.VERDICT_TABLE`). */
type RecordDoc =
  | Doc<'reports'>
  | Doc<'posts'>
  | Doc<'comments'>
  | Doc<'hazards'>
  | Doc<'accessAlerts'>
  | Doc<'photos'>;

/**
 * A photo's facts beyond its row, for the record's rule (B01-5e): whether its uploader withdrew it
 * (`lib/photoAccess.photoWithdrawnAt`, one point read). Every write building a photo's facts reads
 * it, as the reads do, so a lever and its write agree.
 */
export async function photoMembersOf(
  ctx: QueryCtx,
  photo: Doc<'photos'>,
): Promise<{ photoWithdrawn: boolean }> {
  return { photoWithdrawn: (await photoWithdrawnAt(ctx, photo._id)) !== null };
}

/** Each kind as an audit reason names it. */
const KIND_WORD: Record<VerdictTargetType, string> = {
  report: 'report',
  post: 'post',
  comment: 'comment',
  hazard: 'hazard',
  accessAlert: 'access alert',
  photo: 'photo',
};

/**
 * **Keep on the record** (the People record sheet, D248): content its author deleted that no decision
 * holds yet, kept as evidence — a removal recorded on it (an alert, a retraction), which holds it from
 * erasure until a moderator overturns it. The content stays exactly as its author left it. A takeaway,
 * so a reason is required; refused through `lib/recordRules` (the sheet's `can.keep`). Its undo is the
 * overturn (History says so); the result says it can't be undone in place.
 */
export const keepOnRecord = mutation({
  args: {
    targetType: literals(['report', 'post', 'comment', 'hazard', 'accessAlert', 'photo']),
    targetId: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args): Promise<RecordWriteResult> => {
    const actor =
      args.targetType === 'accessAlert'
        ? await requireCapability(ctx, 'access.alert')
        : await requireCapability(ctx, 'content.moderate');
    return keepOnRecordImpl(ctx, actor, args);
  },
});

/** {@link keepOnRecord}'s body, for a caller already let in (the record's model tests probe it). */
export async function keepOnRecordImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  args: { targetType: VerdictTargetType; targetId: string; reason: string },
): Promise<RecordWriteResult> {
  {
    const { reason } = reasonFor(args.reason, true, '');
    const kept = typed(reason);
    const targetId = ctx.db.normalizeId(VERDICT_TABLE[args.targetType], args.targetId);
    const target = targetId ? await ctx.db.get(targetId) : null;
    if (!targetId || !target) throw new ConvexError('Target not found');
    const held = await heldKindOn(ctx, args.targetType, args.targetId);
    const doc = target as RecordDoc;
    const keepFacts = recordFactsOf(
      args.targetType,
      doc,
      held,
      args.targetType === 'photo' ? await photoMembersOf(ctx, doc as Doc<'photos'>) : undefined,
    );
    // Their own content first (D269), then the item: the lever's one rule (`lib/recordRules`).
    const why = recordActorRefusal(actor, keepFacts) ?? recordRefusal(keepFacts, 'keep');
    if (why !== null) throw new ConvexError(why);
    const now = Date.now();
    const actionId =
      args.targetType === 'accessAlert'
        ? await recordAlertVerdict(ctx, actor, doc as Doc<'accessAlerts'>, kept.typed, now, {
            keep: true,
          })
        : await recordOnWithdrawn(ctx, actor, {
            targetType: args.targetType,
            target: doc as WithdrawnTarget,
            status: 'removed',
            reason: kept,
            now,
            keep: true,
          });
    return recordWriteResult(ctx, actor, targetId, actionId);
  }
}

/**
 * Resolve a content flag (D32/D37). `requireCapability('inbox.flag')`; sets the flag terminal status
 * (`actioned` / `dismissed`) + `resolvedBy`/`resolvedAt` and writes one `resolve_flag` /
 * `dismiss_flag` audit row. Taking down the flagged content is a separate `setModerationStatus`
 * call (so the two decisions are each audited).
 */
export const resolveFlag = mutation({
  args: {
    flagId: v.id('contentFlags'),
    resolution: literals(['actioned', 'dismissed']),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const actor = await requireCapability(ctx, 'inbox.flag');
    if (args.reason.trim().length === 0) throw new ConvexError('A reason is required');

    const flag = await ctx.db.get(args.flagId);
    if (!flag) throw new ConvexError('Flag not found');
    // A flag about them, or about their content, is decided by someone else (D269). A flag on a
    // person names them by its target; a content flag the subjects backfill hasn't stamped yet is
    // read from its target, so an unstamped flag is never the way around the rule.
    const known = flagSubject(flag);
    const subject =
      known === undefined ? await flagSubjectOf(ctx, flag.targetType, flag.targetId) : known;
    const own = ownContentRefusal(actor, subject);
    if (own !== null) throw new ConvexError(own);
    // Resolution is terminal and single-shot. Guard it so a stale queue view — two moderators acting
    // on the same open flag, or a re-submit of an already-closed one — can't patch it twice, write a
    // second audit row, or (worse) double-count the disposition metric below and even record the flag
    // under *both* outcomes, poisoning the tuning signal. Convex's OCC makes this race-safe: a
    // concurrent second resolver re-reads the now-terminal status on retry and lands here.
    if (flag.status === 'actioned' || flag.status === 'dismissed') {
      throw new ConvexError('This flag has already been resolved');
    }
    // The filer's withdrawal is final (D248): no moderator decides it after.
    if (flag.status === 'retracted') {
      throw new ConvexError(
        'The person who filed this withdrew it, so there is nothing to resolve.',
      );
    }

    // The Inbox's one rule on the item that holds it (B01-5): above all, no staffer decides a flag
    // they filed (D289). A flag the backfill hasn't reached is filed first, so it gets that answer too.
    const item = await itemToDecide(ctx, flagSource(flag._id));
    if (item) await assertInboxVerb(ctx, actor, item, 'dismiss');

    const now = Date.now();
    // The audit row first, so the flag's Inbox member is stamped with it and the decision's undo
    // (`reopen_flag`) finds the flag by it.
    const actionId = await writeAudit(ctx, {
      actorId: actor._id,
      action: args.resolution === 'actioned' ? 'resolve_flag' : 'dismiss_flag',
      targetType: 'contentFlag',
      targetId: args.flagId,
      reason: args.reason,
      // When it was filed, for a staffer's time to decide (People).
      metadata: { filedAt: flag.createdAt },
      createdAt: now,
    });
    // The status, the Phase 07-2 disposition metric, and the A08 verdict notification — shared with
    // `waterBodies.setPublicAccess`, which closes flags as a side effect of ruling on a lake.
    await closeFlag(ctx, flag, args.resolution, actor._id, now, {
      actionId,
      decision: args.resolution,
    });
    return args.flagId;
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Admin queue queries (Phase 07 read side). Every one gates on a read capability (D217),
// reads off an index, and is bounded — a queue read never `.collect()`s a whole table.
// ─────────────────────────────────────────────────────────────────────────────

/** Cap on how many rows any single queue read returns — queues drain oldest-first, so this is a page. */
const QUEUE_LIMIT = 100;

/** Minimal public attribution for a related profile (never private state) — for queue context. */
interface QueueUser {
  userId: string;
  username: string;
  displayName: string;
  profileImageUrl?: string;
}

async function loadQueueUser(
  ctx: QueryCtx,
  userId: Id<'profiles'> | undefined,
): Promise<QueueUser | null> {
  if (!userId) return null;
  const p = await ctx.db.get(userId);
  if (p === null) return null;
  return {
    userId: p._id,
    username: p.username,
    displayName: p.displayName,
    ...photoOf(p),
  };
}

/** The resolved subject of a flag — enough to triage without opening the item. */
interface FlagTarget {
  exists: boolean;
  /** The author/owner of the flagged content (or the accused, for a `user` flag). */
  author: QueueUser | null;
  /** A short human label for the queue row. */
  summary: string;
  /** Present for reports, posts, comments and hazards, independently of their other statuses. */
  moderationStatus?: string;
}

/** Trim free text and cap it for a queue row. */
function snippet(text: string | undefined): string {
  if (!text) return '';
  const t = text.trim();
  return t.length > 100 ? `${t.slice(0, 100)}…` : t;
}

type FlagTargetKind = Doc<'contentFlags'>['targetType'];
type FlagTargetSummary = Omit<FlagTarget, 'exists' | 'author'> & {
  /** Load a content author's profile, reuse the flagged profile itself, or show no author. */
  author: Id<'profiles'> | QueueUser | null;
};
type FlagTargetReader = (ctx: QueryCtx, rawId: string) => Promise<FlagTargetSummary | null>;

/** Normalize against the right table and read one target; formatting needs no DB access. */
function flagTargetFrom<Table extends TableNames>(
  table: Table,
  summarize: (doc: Doc<Table>) => FlagTargetSummary,
): FlagTargetReader {
  return async (ctx, rawId) => {
    const id = ctx.db.normalizeId(table, rawId);
    const doc = id ? await ctx.db.get(table, id) : null;
    return doc ? summarize(doc) : null;
  };
}

/** A report's words are its own or its post's (`lib/reportWords`): the one target that reads a second row. */
const reportFlagTarget: FlagTargetReader = async (ctx, rawId) => {
  const id = ctx.db.normalizeId('reports', rawId);
  const doc = id ? await ctx.db.get(id) : null;
  if (!doc) return null;
  const post = hasOwnWords(doc) || !doc.postId ? null : await ctx.db.get(doc.postId);
  return {
    author: doc.authorId,
    summary: snippet(reportLine(doc, post)) || 'Ice report',
    moderationStatus: doc.moderationStatus,
  };
};

const FLAG_TARGET_READERS = {
  report: reportFlagTarget,
  post: flagTargetFrom('posts', (doc) => ({
    author: doc.authorId,
    summary: doc.title || snippet(doc.body) || 'Post',
    moderationStatus: doc.moderationStatus,
  })),
  comment: flagTargetFrom('comments', (doc) => ({
    author: doc.authorId,
    summary: snippet(doc.body) || 'Comment',
    moderationStatus: doc.moderationStatus,
  })),
  hazard: flagTargetFrom('hazards', (doc) => ({
    author: doc.createdByUserId,
    summary: `Hazard: ${doc.type}`,
    moderationStatus: doc.moderationStatus,
  })),
  photo: flagTargetFrom('photos', (doc) => ({
    author: doc.uploaderId,
    summary: snippet(doc.caption) || 'Photo',
    moderationStatus: doc.moderationStatus,
  })),
  accessAlert: flagTargetFrom('accessAlerts', (doc) => ({
    author: doc.createdByUserId,
    // The reason is the claim; the note is its evidence, so lead with it when available.
    summary: snippet(doc.note) || `Access alert: ${doc.reason}`,
  })),
  waterbody: flagTargetFrom('waterBodies', (doc) => ({
    // Whoever drew the outline didn't make the access claim. No per-author actions on a body.
    author: null,
    summary: doc.name ? `Lake: ${doc.name}` : 'Unnamed water body',
  })),
  lakeCam: flagTargetFrom('lakeCams', (doc) => ({
    // Somebody else's camera, so no skater is behind it.
    author: null,
    summary: `Camera: ${doc.name}`,
  })),
  user: flagTargetFrom('profiles', (doc) => ({
    // The accused is the target. Reuse the profile we already loaded.
    author: { userId: doc._id, username: doc.username, displayName: doc.displayName },
    summary: `User: @${doc.username}`,
  })),
} satisfies Record<FlagTargetKind, FlagTargetReader>;

/**
 * Resolve a flag's target for queue triage (D37): its target (a report's post too), and one profile read.
 */
async function resolveFlagTarget(
  ctx: QueryCtx,
  targetType: FlagTargetKind,
  rawTargetId: string,
): Promise<FlagTarget> {
  const target = await FLAG_TARGET_READERS[targetType](ctx, rawTargetId);
  if (!target) return { exists: false, author: null, summary: '(deleted)' };
  const { author, ...summary } = target;
  return {
    exists: true,
    ...summary,
    author: typeof author === 'string' ? await loadQueueUser(ctx, author) : author,
  };
}

/** A flag as the queue presents it — the row, who filed it, and the resolved subject. */
interface FlagView {
  id: string;
  targetType: Doc<'contentFlags'>['targetType'];
  targetId: string;
  reason: Doc<'contentFlags'>['reason'];
  note?: string;
  status: Doc<'contentFlags'>['status'];
  createdAt: number;
  flagger: QueueUser | null;
  target: FlagTarget;
  /**
   * Auto-flag bundling (A02). `occurrences` is how many times this problem has been recorded — the
   * count a stream of identical rows was hiding, and the moderator's actual input to the D57 lever.
   * `priorResolvedAt`/`priorResolution` come from the superseded terminal row, so the queue can say
   * "4th occurrence · last dismissed 6d ago" rather than making someone go looking.
   */
  occurrences: number;
  lastOccurrenceAt?: number;
  priorResolvedAt?: number;
  priorResolution?: Doc<'contentFlags'>['status'];
}

async function toFlagView(ctx: QueryCtx, flag: Doc<'contentFlags'>): Promise<FlagView> {
  // One `get` on the superseded row, and only for a flag that actually supersedes one — which is the
  // rare case, since most flags are somebody's first.
  const prior = flag.supersedesFlagId ? await ctx.db.get(flag.supersedesFlagId) : null;
  return {
    id: flag._id,
    targetType: flag.targetType,
    targetId: flag.targetId,
    reason: flag.reason,
    ...(flag.note !== undefined ? { note: flag.note } : {}),
    status: flag.status,
    createdAt: flag.createdAt,
    flagger: await loadQueueUser(ctx, flag.flaggerId),
    target: await resolveFlagTarget(ctx, flag.targetType, flag.targetId),
    // Absent reads as 1: every flag filed before bundling shipped is its own single occurrence.
    occurrences: flag.occurrences ?? 1,
    ...(flag.lastOccurrenceAt !== undefined ? { lastOccurrenceAt: flag.lastOccurrenceAt } : {}),
    ...(prior?.resolvedAt !== undefined ? { priorResolvedAt: prior.resolvedAt } : {}),
    ...(prior ? { priorResolution: prior.status } : {}),
  };
}

/**
 * One lake's worth of "no public access" reports, collapsed (A06f).
 *
 * **The only flag reason the queue groups**, because it is the only one many people can independently
 * make about the same target: five people reporting one lake is one job, not five, and the count is
 * the signal rather than noise to page past. Every other reason is a claim about one thing somebody
 * wrote, where five flags on one comment really are five opinions about one object.
 */
export interface AccessReportGroup {
  waterBodyId: string;
  name: string;
  /** Distinct reporters: one open flag per person for this one reason, so the rows *are* the people. */
  count: number;
  firstReportedAt: number;
  /** What the reporters said, newest first. The evidence a moderator actually rules on. */
  notes: string[];
  /**
   * Set when these reports post-date a prior `open` ruling — "disputes a review from March 2026".
   *
   * Derived from the two timestamps rather than stored on the flag: a stored copy would keep naming a
   * decision that a later re-ruling had already replaced.
   */
  disputesReviewFrom?: number;
}

/** One member of a Post, as the restore chooser shows it. */
export interface PostRestoreMember {
  reportId: Id<'reports'>;
  status: ModerationStatus;
  waterBodyName: string | null;
  skateEndTime: number;
  /** Why it is down: the last word on it. Absent for a visible member. */
  down?: { action: string; by: QueueUser | null; at: number; reason: string };
  standing: PostRestoreStanding;
  /** When its author deleted it (then it can never come back with the Post); `null` if they didn't. */
  authorDeletedAt: number | null;
}

/**
 * What the Post-restore chooser needs (founder call, 2026-11-13): each member — what it is, why it
 * is down, and whether it can be chosen — and whether a plain restore would bring a Report back on
 * its own (then no chooser is needed). Bounded by the Post's member cap, which the Post's write
 * enforces; the members are the plan's own reads, so the list and the verdict can't disagree.
 */
export const postRestoreChoices = query({
  args: { postId: v.id('posts') },
  handler: async (ctx, { postId }) => {
    // `content.read`, the read half of `content.moderate`: hidden content, read in full. A query
    // can't take a write capability (a departing moderator still reads), and the restore it feeds
    // is gated on `content.moderate` itself.
    await requireCapability(ctx, 'content.read');
    const post = await ctx.db.get(postId);
    if (!post) return null;
    const plan = await planPostRestore(ctx, post, {});
    const members: PostRestoreMember[] = [];
    for (const { report, last, standing } of plan.members) {
      const body = await ctx.db.get(report.waterBodyId);
      members.push({
        reportId: report._id,
        status: report.moderationStatus,
        waterBodyName: body?.name ?? null,
        skateEndTime: report.skateEndTime,
        authorDeletedAt: report.authorDeletedAt ?? null,
        ...(last
          ? {
              down: {
                action: last.action,
                by: await loadQueueUser(ctx, last.actorId),
                at: last.createdAt,
                reason: last.reason,
              },
            }
          : {}),
        standing,
      });
    }
    // A Post its author deleted never comes back, whatever is in it (founder ruling, 2026-11-13).
    const withdrawn = post.authorDeletedAt !== undefined;
    const plainRestoreBringsBack = !withdrawn && plan.visibleAfter > 0;
    return {
      postStatus: post.moderationStatus,
      /** A plain restore shows the Post with at least one Report: no choice is needed. */
      plainRestoreBringsBack,
      /** Something can bring the Post back — the plain restore, or a choice. */
      restorable: !withdrawn && (plainRestoreBringsBack || plan.choosable > 0),
      /**
       * What the chooser says when a plain restore isn't enough, in the words the restore's own
       * refusal uses: why a choice is needed, or why the Post can't come back.
       */
      prompt: withdrawn
        ? AUTHOR_DELETED_RESTORE
        : plainRestoreBringsBack
          ? null
          : plan.choosable > 0
            ? POST_RESTORE_NEEDS_A_CHOICE
            : POST_UNRESTORABLE,
      members,
    };
  },
});

/**
 * The moderator flag queue (D37/D3). Open flags off `by_status`, oldest-first (a queue
 * drains front-to-back so nothing rots), split into a **priority lane** — what `flagLane` calls safety, an
 * `unsafe_false_report` or a camera that `shows_a_home`, is an incident and not FIFO spam (D3) — a standard lane, and the A06f **access lane**, which is
 * grouped by lake and ranked by how many people agree rather than by age. Each row carries its
 * resolved subject so a moderator can triage without opening every item. Bounded to `QUEUE_LIMIT` per
 * status.
 */
export const listFlags = query({
  args: {},
  handler: async (
    ctx,
  ): Promise<{
    priority: FlagView[];
    standard: FlagView[];
    accessReports: AccessReportGroup[];
  }> => {
    const viewer = await requireCapability(ctx, 'inbox.read');
    // Oldest first so the queue is a true work order, and none about the viewer (`lib/ownFlags`).
    const { flags: rows } = await readOpenFlags(ctx, QUEUE_LIMIT, viewer._id);

    const accessRows = rows.filter(
      (f) => f.targetType === 'waterbody' && f.reason === 'no_public_access',
    );
    // The access rows leave the flat lanes entirely — showing a lake in both places would put the
    // same job in front of a moderator twice, once collapsed and once not.
    const flat = rows.filter((f) => !accessRows.includes(f));
    const views = await Promise.all(flat.map((f) => toFlagView(ctx, f)));

    return {
      priority: views.filter((v) => flagLane(v) === 'safety'),
      standard: views.filter((v) => flagLane(v) !== 'safety'),
      accessReports: await groupAccessReports(ctx, accessRows),
    };
  },
});

/** Collapse per-reporter rows into one job per lake, most-corroborated first. */
async function groupAccessReports(
  ctx: QueryCtx,
  rows: Doc<'contentFlags'>[],
): Promise<AccessReportGroup[]> {
  const byBody = new Map<string, Doc<'contentFlags'>[]>();
  for (const row of rows) {
    const held = byBody.get(row.targetId);
    if (held) held.push(row);
    else byBody.set(row.targetId, [row]);
  }

  const groups: AccessReportGroup[] = [];
  for (const [targetId, flags] of byBody) {
    const id = ctx.db.normalizeId('waterBodies', targetId);
    const body = id ? await ctx.db.get(id) : null;
    // A body deleted out from under its reports has no job left to do; the rows stay for the record.
    if (!body) continue;
    const newestFirst = [...flags].sort((a, b) => b.createdAt - a.createdAt);
    const firstReportedAt = Math.min(...flags.map((f) => f.createdAt));
    const disputed = disputesReview(body.publicAccess, Math.max(...flags.map((f) => f.createdAt)));
    groups.push({
      waterBodyId: targetId,
      name: body.name || 'Unnamed water body',
      count: flags.length,
      firstReportedAt,
      notes: newestFirst.map((f) => f.note?.trim()).filter((n): n is string => Boolean(n)),
      ...(disputed ? { disputesReviewFrom: disputed.decidedAt } : {}),
    });
  }

  // Most-corroborated first — the founder's "the more users, the higher it rises". Age breaks ties so
  // two lakes with one report each still drain front-to-back.
  return groups.sort((a, b) => b.count - a.count || a.firstReportedAt - b.firstReportedAt);
}

/** An audit row as the dashboard/history panel presents it — the action plus who took it. */
interface ActionView {
  id: string;
  action: Doc<'moderationActions'>['action'];
  targetType: Doc<'moderationActions'>['targetType'];
  targetId: string;
  reason: string;
  metadata?: unknown;
  createdAt: number;
  actor: QueueUser | null;
  /** Set on the row an undo wrote: the row it undid (D226). */
  undoesActionId?: string;
  /** The script or agent the actor made the write through (D256): "Teagan via seed-destinations". */
  via?: string;
  /** Whether the viewer can undo this row now, and if not, why (D226). */
  undo: UndoState;
  /**
   * The name the target goes by — a body's (its stored library row) or a person's (S5). Absent for
   * other kinds, and for a body or person no longer there (or a body whose row isn't built yet).
   */
  targetLabel?: string;
  /**
   * The body a target hangs on (a sub-area, landmark, put-in, lot or access alert), so the feed opens
   * it in that body's console (B01-7b) — the retired water list held them before. Absent for other
   * kinds, and where no body is on record.
   */
  bodyId?: string;
}

/** The targets that hang on a body: the feed links each into its body's console (B01-7b). */
const ON_BODY_TARGETS: ReadonlySet<ModerationTargetType> = new Set([
  'waterBodySubArea',
  'bodyLandmark',
  'putIn',
  'parkingArea',
  'accessAlert',
  'lakeCam',
]);

/**
 * The body each on-body target hangs on, by target: one small read per distinct target — the audit
 * row's own body link (`auditBodyLinks.by_action`, written beside the row, so a target deleted since
 * still answers; a lot serving several bodies, the first it was linked to), else, for an access
 * alert (which the links don't name), the alert's own `waterBodyId`. Bounded by the page.
 */
async function targetBodyIds(
  ctx: QueryCtx,
  rows: readonly Doc<'moderationActions'>[],
): Promise<Map<string, string>> {
  const first = new Map<string, Doc<'moderationActions'>>();
  for (const row of rows) {
    if (ON_BODY_TARGETS.has(row.targetType) && !first.has(targetKey(row))) {
      first.set(targetKey(row), row);
    }
  }
  // All at once: the page's rounds stay its few (`undoRounds.test.ts`), however many targets.
  const found = await Promise.all(
    [...first].map(async ([key, row]): Promise<[string, string] | null> => {
      const link = await ctx.db
        .query('auditBodyLinks')
        .withIndex('by_action', (q) => q.eq('actionId', row._id))
        .first();
      if (link !== null) return [key, link.waterBodyId];
      if (row.targetType !== 'accessAlert') return null;
      const id = ctx.db.normalizeId('accessAlerts', row.targetId);
      const alert = id === null ? null : await ctx.db.get(id);
      return alert === null ? null : [key, alert.waterBodyId];
    }),
  );
  return new Map(found.filter((f): f is [string, string] => f !== null));
}

async function toActionView(
  ctx: QueryCtx,
  a: Doc<'moderationActions'>,
  shared: {
    labels: Map<string, string | null>;
    actors: Map<string, Promise<QueueUser | null>>;
    bodies: Map<string, string>;
  },
  undo: UndoState,
): Promise<ActionView> {
  // Labels and actors are read once per distinct target and person across the page (B01-3c).
  const targetLabel = shared.labels.get(targetKey(a)) ?? null;
  const bodyId = shared.bodies.get(targetKey(a));
  const actorKey = a.actorId ?? '';
  let actor = shared.actors.get(actorKey);
  if (actor === undefined) {
    actor = loadQueueUser(ctx, a.actorId);
    shared.actors.set(actorKey, actor);
  }
  const who = await actor;
  return {
    ...(targetLabel !== null ? { targetLabel } : {}),
    ...(bodyId !== undefined ? { bodyId } : {}),
    ...(a.undoesActionId !== undefined ? { undoesActionId: a.undoesActionId } : {}),
    ...(a.via !== undefined ? { via: a.via } : {}),
    undo,
    id: a._id,
    action: a.action,
    targetType: a.targetType,
    targetId: a.targetId,
    reason: a.reason,
    ...sentMetadata(a.metadata),
    createdAt: a.createdAt,
    actor: who,
  };
}

/**
 * The moderation audit trail (D37) — newest first. Filter by `targetType`+`targetId` (a user/report's
 * full history, off `by_target`), by `actorId` (one moderator's actions, off `by_actor`), or neither
 * (the dashboard's recent-actions panel, off the implicit creation-time order). Always bounded.
 */
export const listActions = query({
  args: {
    targetType: v.optional(literals(MODERATION_TARGET_TYPES)),
    targetId: v.optional(v.string()),
    actorId: v.optional(v.id('profiles')),
    action: v.optional(literals(MODERATION_ACTIONS)),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<ActionView[]> =>
    listActionsPage(ctx, await requireCapability(ctx, 'audit.read'), args),
});

/** `listActions`' body, for a viewer already let in. */
export async function listActionsPage(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  args: {
    targetType?: ModerationTargetType;
    targetId?: string;
    actorId?: Id<'profiles'>;
    action?: ModerationAction;
    limit?: number;
  },
): Promise<ActionView[]> {
  const limit = Math.min(args.limit ?? QUEUE_LIMIT, QUEUE_LIMIT);

  const { targetType, targetId, actorId, action } = args;
  // Normalized at the edge: a target is both halves or neither, and a verb filter is read in the
  // index, which only a target's history has (`by_target_action`) — never filtered over a page
  // already capped, which would hand back a short list as if it were whole.
  if ((targetType === undefined) !== (targetId === undefined)) {
    throw new ConvexError('A target needs both its type and its id');
  }
  if (action !== undefined && targetType === undefined) {
    throw new ConvexError('Filtering by action needs a target');
  }
  let rows: Doc<'moderationActions'>[];
  if (targetType !== undefined && targetId !== undefined) {
    // The same read the Body console's history makes for a target (`lib/auditReads`): one rule.
    rows = await auditRowsOn(
      ctx,
      { targetType, targetId, ...(action !== undefined ? { action } : {}) },
      limit,
    );
  } else if (actorId !== undefined) {
    rows = await ctx.db
      .query('moderationActions')
      .withIndex('by_actor', (q) => q.eq('actorId', actorId))
      .order('desc')
      .take(limit);
  } else {
    rows = await ctx.db.query('moderationActions').order('desc').take(limit);
  }

  // Who holds a grant is for its holders only (D227, D426), in History as on the People row.
  // Nor is a decision on a flag about the viewer theirs to read (`lib/ownFlags`).
  const visible = await withoutOwnFlagRows(ctx, viewer._id, withoutHiddenGrantRows(viewer, rows));
  // At most one label read per distinct target and one profile read per distinct actor, plus each
  // row's undo state (a few indexed reads) — a full page of 100 stays well inside 4,096 calls.
  // The labels and the page's undo states at once — the undo states in one reading, their refusal
  // checks in page order (`undoStates`, B01-3h) — then every row's actor at once. Both charge the
  // request's budget, so the labels' charges (a rowless person's profile) wait for the undo states:
  // run together, which refusal checks fit and who is named would turn on settling order.
  // One landmark's own history is a view of one row in effect: its refusals run the full rule.
  const undoing = undoStates(
    ctx,
    viewer,
    visible,
    args.targetType === 'bodyLandmark' && args.targetId !== undefined ? 'one' : 'list',
  );
  const [labels, undos] = await Promise.all([auditTargetLabels(ctx, visible, undoing), undoing]);
  // After both, in page order: what the page's bodies are read for never turns on settling order.
  const bodies = await targetBodyIds(ctx, visible);
  const shared = { labels, actors: new Map(), bodies };
  return Promise.all(visible.map((a, i) => toActionView(ctx, a, shared, undos[i] as UndoState)));
}

// ─────────────────────────────────────────────────────────────────────────────
// User-lifecycle + posting-permission mutations (Phase 07 write side). All moderator-level per the
// D37 refinement (2026-07-23) — a moderator handling a hateful account can act without escalating.
// Each writes exactly one `moderationActions` row; role-grant/revoke live in `admin.ts` (admin-only).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Load a user a moderator is about to act on, refused through the one rule the People page's `can`
 * reads (`lib/peopleCan`): never your own account, never an admin unless you are one (D37), never an
 * account being deleted or deleted — and for the status levers, never one in its deletion window nor
 * the last holder of a grant (D252, D426).
 */
async function loadModeratableUser(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  userId: Id<'profiles'>,
  write: PersonWrite,
): Promise<Doc<'profiles'>> {
  const target = await ctx.db.get(userId);
  if (!target) throw new ConvexError('User not found');
  await assertWrite(ctx, actor, target, write);
  return target;
}

/**
 * Mirror a ban, or its lift, to Clerk (fire and forget: a mutation can't fetch). The Convex status
 * gate is the boundary; Clerk's lock only stops new sign-ins, and `clerkAdmin.setBanned` retries,
 * then pages a human. Idempotent on Clerk's side, so a repeat press resends it safely.
 */
async function syncClerkBan(
  ctx: MutationCtx,
  target: Doc<'profiles'>,
  banned: boolean,
): Promise<void> {
  // A fake person from the dev seed has no Clerk account: nothing to mirror (D287).
  if (isSeedProfile(target)) return;
  await ctx.scheduler.runAfter(0, internal.clerkAdmin.setBanned, {
    clerkUserId: target.clerkUserId,
    banned,
  });
}

/** A status write starts the lapsed-suspension sweep's record over (`peopleJobs`). */
const LAPSE_CLEARED = {
  lapseAttempts: undefined,
  lapseErrorClass: undefined,
  lapseParkedAt: undefined,
  lapseRetriedAt: undefined,
} as const;

/** A status write that clears the sweep's attempt state clears its Machinery mirror with it (D258). */
async function clearLapseMirror(ctx: MutationCtx, userId: Id<'profiles'>): Promise<void> {
  await clearFailure(ctx, 'lapses', userId);
}

/**
 * What a person write returns (H3): the person, and — only when this viewer can undo the row it wrote
 * right now (`undoState` says available) — that row and whether its undo asks a reason, so the
 * console's toast offers Undo without a second read and never offers one the undo would refuse.
 * `undoable: false` when it can't be undone now (a lift of a suspension that had already run out, a
 * suspension replacing one that had run out). `changed: false` when the write would have changed
 * nothing, so it wrote nothing ({@link unchanged}).
 */
export type PersonWriteResult = { userId: Id<'profiles'> } & (
  | ({ changed: true } & (
      | { undoable: true; actionId: Id<'moderationActions'>; undoNeedsReason: boolean }
      | { undoable: false }
    ))
  | { changed: false; undoable: false }
);

/**
 * A person write that would leave the person exactly as they were (D270): nothing is written — no
 * audit row, no undo — and the answer says so, so the console tells the operator nothing changed.
 */
function unchanged(userId: Id<'profiles'>): PersonWriteResult {
  return { userId, changed: false, undoable: false };
}

/**
 * A person write's answer, from the undo engine's own reading of the row for this viewer — in the
 * toast's scope (`one`, as `undo.latestOwn` reads it), so what the write offers is what the toast does.
 * The viewer is read **as the write left them**, never the copy loaded before it: a write can change
 * its own caller's standing (a holder stepping down loses the grant its undo needs), and the toast
 * and the undo reload the caller. Read here, once, so no write can forget it — the write's own read,
 * uncharged like the row's: a mutation's request budget (`lib/readBudget.requestBudget`) is its
 * helpers' allowance, and a charge that could throw would undo a write that already succeeded.
 */
export async function personWriteResult(
  ctx: MutationCtx,
  actorId: Id<'profiles'>,
  userId: Id<'profiles'>,
  actionId: Id<'moderationActions'>,
): Promise<PersonWriteResult> {
  const offer = await undoOfferAfterWrite(ctx, actorId, actionId);
  return offer.undoable
    ? { userId, changed: true, actionId, ...offer }
    : { userId, changed: true, undoable: false };
}

/**
 * **The one reading of what a write offers to undo** (H3), for every write that returns its row — the
 * person writes and the record sheet's: the caller re-read as the write left them (never the copy
 * loaded before it), and the undo engine's answer for the row in the toast's scope (`one`, as
 * `undo.latestOwn` reads it). Its reads are the write's own, uncharged (see `personWriteResult`).
 */
export async function undoOfferAfterWrite(
  ctx: QueryCtx | MutationCtx,
  actorId: Id<'profiles'>,
  actionId: Id<'moderationActions'>,
): Promise<{ undoable: true; undoNeedsReason: boolean } | { undoable: false }> {
  const actor = await ctx.db.get(actorId);
  const row = actor ? await ctx.db.get(actionId) : null;
  const state = actor && row ? await undoState(ctx, actor, row, 'one') : null;
  return state?.state === 'available'
    ? { undoable: true, undoNeedsReason: state.needsReason }
    : { undoable: false };
}

/**
 * {@link undoOfferAfterWrite} for a write in a module the undo engine itself imports (B01-5c): the
 * drawn review lives in `waterBodies.ts`, which the engine's body handlers import, so a static
 * import of the engine from there would close a cycle. Such a write asks this through
 * `ctx.runQuery` instead — a function reference, no import edge — inside its own transaction, so
 * the offer reads the write it follows (`lib/decisionResult`).
 */
export const undoOfferForRow = internalQuery({
  args: { actorId: v.id('profiles'), actionId: v.id('moderationActions') },
  handler: (ctx, { actorId, actionId }) => undoOfferAfterWrite(ctx, actorId, actionId),
});

async function auditUser(
  ctx: MutationCtx,
  actorId: Id<'profiles'>,
  action: 'ban' | 'suspend' | 'unban' | 'set_posting_permission',
  userId: Id<'profiles'>,
  reason: AuditReason,
  metadata?: Record<string, unknown>,
): Promise<Id<'moderationActions'>> {
  // A status write is written only when it sets new terms (D270), so it dates the row's status
  // anew (`lib/statusTerms`); a posting right leaves it alone.
  await refreshPersonRow(ctx, userId, { termsSet: action !== 'set_posting_permission' });
  return writePersonAudit(ctx, {
    actorId,
    action,
    targetType: 'user',
    targetId: userId,
    reason,
    ...(metadata !== undefined ? { metadata } : {}),
    createdAt: Date.now(),
  });
}

/**
 * Ban a user indefinitely (D37). Patches `status: banned` + reason + `moderatedByUserId`, clears any
 * suspension window, audits `ban`, and — belt + suspenders — locks the Clerk user so no new session
 * issues. The Convex `status` gate (`requireProfile`) is the real boundary; the Clerk lock just stops
 * fresh sign-ins. A ban preserves the account for appeal/reversal (distinct from D33 deletion).
 */
export const banUser = mutation({
  args: { userId: v.id('profiles'), reason: v.string() },
  handler: async (ctx, { userId, reason }) => {
    const actor = await requireCapability(ctx, 'people.discipline');
    return banImpl(ctx, actor, { userId, reason });
  },
});

/**
 * What a lifecycle action replaced — the person's whole terms, so its undo puts back exactly that
 * (D226): the reading the no-op test and `lib/statusTerms` make, never a second copy of it.
 */
const statusPrev = statusTermsOf;

export async function banImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    userId,
    reason: given,
    statusReason: kept,
  }: {
    userId: Id<'profiles'>;
    reason: string;
    /**
     * The person's reason to put on file, when it isn't this write's own: an undo puts back the
     * terms it undoes — their reason too — and audits its own reason for the undo (`null`: none
     * was recorded).
     */
    statusReason?: string | null;
  },
): Promise<PersonWriteResult> {
  // The one normalizer (`lib/audit.checkedReason`): compared and kept trimmed, refused past the cap.
  const reason = checkedReason(given);
  {
    if (reason.length === 0) throw new ConvexError('A reason is required');
    // Refused on an account in or past its deletion, and for a grant's last holder (D252), here and
    // in an undo that puts a ban back, which comes through this same writer.
    const target = await loadModeratableUser(ctx, actor, userId, { kind: 'ban' });
    const onFile = kept === undefined ? reason : kept;
    const terms = { status: 'banned' as const, statusReason: onFile, suspendedUntil: null };
    if (sameStatusTerms(statusTermsOf(target), terms)) {
      // The terms stand, but the Clerk lock is a mirror no one tracks: if its sync gave up, pressing
      // again is how it is repaired — so it is sent again, and nothing else is written (D270).
      await syncClerkBan(ctx, target, true);
      return unchanged(userId);
    }

    await ctx.db.patch(userId, {
      status: 'banned',
      statusReason: onFile ?? undefined,
      suspendedUntil: undefined,
      moderatedByUserId: actor._id,
      ...LAPSE_CLEARED,
    });
    await clearLapseMirror(ctx, userId);
    const actionId = await auditUser(ctx, actor._id, 'ban', userId, typed(reason), {
      // The terms it set (`lib/statusTerms`): its reason on file may not be the row's own.
      statusReason: onFile,
      prev: statusPrev(target),
    });
    // Fire-and-forget: a mutation can't fetch. Permanent bans only touch Clerk (founder decision).
    await syncClerkBan(ctx, target, true);
    return personWriteResult(ctx, actor._id, userId, actionId);
  }
}

/**
 * Temporarily suspend a user until `suspendedUntil` (D37). The Convex gate (`requireProfile`) rejects
 * while the window is open and **auto-lifts** with no cron — so, per the founder decision (2026-07-23),
 * a suspension deliberately never locks Clerk (that would leave the user locked out of sign-in after
 * the window naturally expired), and one that replaces a ban lifts the ban's lock. Audits `suspend`
 * with the window in metadata.
 */
export const suspendUser = mutation({
  args: { userId: v.id('profiles'), reason: v.string(), suspendedUntil: v.number() },
  handler: async (ctx, { userId, reason, suspendedUntil }) => {
    const actor = await requireCapability(ctx, 'people.discipline');
    return suspendImpl(ctx, actor, { userId, reason, suspendedUntil });
  },
});

export async function suspendImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    userId,
    reason: given,
    suspendedUntil,
    statusReason: kept,
  }: {
    userId: Id<'profiles'>;
    reason: string;
    suspendedUntil: number;
    /** As `banImpl`'s: the person's reason to put on file when it isn't this write's own. */
    statusReason?: string | null;
  },
): Promise<PersonWriteResult> {
  // The one normalizer (`lib/audit.checkedReason`): compared and kept trimmed, refused past the cap.
  const reason = checkedReason(given);
  {
    if (reason.length === 0) throw new ConvexError('A reason is required');
    if (suspendedUntil <= Date.now()) {
      throw new ConvexError('Suspension must end in the future');
    }
    // The same rule for a suspension: a suspended editor can't edit or pass the grant on (D252),
    // and a suspension that later lapsed would unlock an account partway through its deletion.
    const target = await loadModeratableUser(ctx, actor, userId, { kind: 'suspend' });
    const onFile = kept === undefined ? reason : kept;
    const terms = { status: 'suspended' as const, statusReason: onFile, suspendedUntil };
    if (sameStatusTerms(statusTermsOf(target), terms)) {
      // A suspension never locks Clerk: the unlock a ban's replacement sent is resent too.
      await syncClerkBan(ctx, target, false);
      return unchanged(userId);
    }

    await ctx.db.patch(userId, {
      status: 'suspended',
      statusReason: onFile ?? undefined,
      suspendedUntil,
      moderatedByUserId: actor._id,
      ...LAPSE_CLEARED,
    });
    await clearLapseMirror(ctx, userId);
    const actionId = await auditUser(ctx, actor._id, 'suspend', userId, typed(reason), {
      suspendedUntil,
      statusReason: onFile,
      prev: statusPrev(target),
    });
    // A suspension that replaces a ban — softened on appeal, or a ban's undo back to the suspension
    // it replaced (D226) — has to lift the ban's Clerk lock too: a suspension never holds one, so
    // left in place it would outlive the window and lock the person out for good (the reason above).
    if (target.status === 'banned') await syncClerkBan(ctx, target, false);
    return personWriteResult(ctx, actor._id, userId, actionId);
  }
}

/**
 * Lift a ban or suspension (D37) — returns the account to `active`, clears the suspension window +
 * reason, audits `unban`, and unlocks the Clerk user (reverses a prior ban; harmless if they were only
 * suspended). A lift of an account already active changes nothing, so it writes nothing (D270).
 */
export const unbanUser = mutation({
  // Giving back asks no reason (D226): one typed is kept, and none gets a default.
  args: { userId: v.id('profiles'), reason: v.optional(v.string()) },
  handler: async (ctx, { userId, reason }) => {
    const actor = await requireCapability(ctx, 'people.discipline');
    return unbanImpl(ctx, actor, { userId, reason });
  },
});

/** Why a lift is refused on an account on its way out, or gone (`lib/peopleCan`'s words). */
export const LIFT_REFUSALS = {
  deleting: DISCIPLINE_REFUSALS.liftLeaving,
  deleted: DISCIPLINE_REFUSALS.liftDeleted,
} as const;

export async function unbanImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { userId, reason: given }: { userId: Id<'profiles'>; reason?: string },
): Promise<PersonWriteResult> {
  {
    const { reason, defaulted } = reasonFor(given, false, 'Lifted');
    // A lift puts the account back to `active`, which would bring a deleted one back and let a
    // departing one write again (D33, D62). Refused here, so an undo that lifts is refused too.
    const target = await loadModeratableUser(ctx, actor, userId, { kind: 'lift' });
    const terms = { status: 'active' as const, statusReason: null, suspendedUntil: null };
    if (sameStatusTerms(statusTermsOf(target), terms)) {
      // The same for the unlock: an active account left locked in Clerk is repaired by a lift.
      await syncClerkBan(ctx, target, false);
      return unchanged(userId);
    }

    await ctx.db.patch(userId, {
      status: 'active',
      statusReason: undefined,
      suspendedUntil: undefined,
      moderatedByUserId: actor._id,
      ...LAPSE_CLEARED,
    });
    await clearLapseMirror(ctx, userId);
    const actionId = await auditUser(ctx, actor._id, 'unban', userId, typed(reason), {
      prev: statusPrev(target),
      ...(defaulted ? { reasonDefaulted: true } : {}),
    });
    await syncClerkBan(ctx, target, false);
    return personWriteResult(ctx, actor._id, userId, actionId);
  }
}

/**
 * Set (or clear) a requester's **open-bounty cap** (D57's deferred bounty lever, built in A02).
 *
 * A sibling of `setPostingPermission` rather than an argument on it, and the reason is mechanical:
 * that mutation's shape is `permission: 'reports' | 'hazards' | 'comments'` × `allowed: boolean`,
 * patched through a field map. A nullable *int* doesn't fit it. What is reusable gets reused — the
 * same `loadModeratableUser` guard and the same `set_posting_permission` audit action — so the
 * moderation log still reads as one story rather than growing a parallel vocabulary for one field.
 *
 * `undefined` clears back to the global cap; `0` blocks bounty posting outright while leaving reports
 * and hazards untouched, which is the proportionality the whole D57 family exists for.
 */
export const setBountyPostLimit = mutation({
  args: {
    userId: v.id('profiles'),
    /** Absent ⇒ back to the global cap. */
    limit: v.optional(v.number()),
    /** Asked only when the limit goes down (D226). */
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { userId, limit, reason }) => {
    const actor = await requireCapability(ctx, 'people.discipline');
    return setBountyLimitImpl(ctx, actor, { userId, limit, reason });
  },
});

export async function setBountyLimitImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  { userId, limit, reason: given }: { userId: Id<'profiles'>; limit?: number; reason?: string },
): Promise<PersonWriteResult> {
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
    throw new ConvexError('A bounty limit has to be a whole number, zero or more');
  }
  const target = await loadModeratableUser(ctx, actor, userId, { kind: 'bountyLimit' });
  if (bountyLimitAlreadyIs(target, limit)) return unchanged(userId);
  // Lowering the limit in force takes something away and asks why; raising or clearing it does not.
  const { reason, defaulted } = reasonFor(
    given,
    effectiveBountyLimitOf(limit) < effectiveBountyLimitOf(target.activeBountyPostLimit),
    'Bounty limit raised',
  );

  await ctx.db.patch(userId, { activeBountyPostLimit: limit });
  const actionId = await auditUser(
    ctx,
    actor._id,
    'set_posting_permission',
    userId,
    typed(reason),
    {
      permission: 'bounties',
      limit: limit ?? null,
      prev: { limit: target.activeBountyPostLimit ?? null },
      ...(defaulted ? { reasonDefaulted: true } : {}),
    },
  );
  return personWriteResult(ctx, actor._id, userId, actionId);
}

/** The default audit reason when a right is given back without one (D226). */
const RESTORED_REASON: Record<PostingPermission, string> = {
  reports: 'Report posting restored',
  hazards: 'Hazard posting restored',
  comments: 'Commenting restored',
  flagging: 'Flagging restored',
  groups: 'Sharing to groups restored',
};

/**
 * Restrict or restore a single posting right (D57) — the lever finer than suspend/ban. A user who
 * abuses one surface loses *that* surface (proportionate, appealable, reversible) while their other
 * contributions stand. Stores the boolean (`false` = restricted; `true` = explicitly allowed), audits
 * `set_posting_permission` with which right + direction.
 */
export const setPostingPermission = mutation({
  args: {
    userId: v.id('profiles'),
    permission: literals(['reports', 'hazards', 'comments', 'flagging', 'groups']),
    allowed: v.boolean(),
    /** Asked only when a right is taken away (D226). */
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { userId, permission, allowed, reason }) => {
    const actor = await requireCapability(ctx, 'people.discipline');
    return setPostingPermissionImpl(ctx, actor, { userId, permission, allowed, reason });
  },
});

export type { PostingPermission };

export async function setPostingPermissionImpl(
  ctx: MutationCtx,
  actor: Doc<'profiles'>,
  {
    userId,
    permission,
    allowed,
    reason: given,
  }: { userId: Id<'profiles'>; permission: PostingPermission; allowed: boolean; reason?: string },
): Promise<PersonWriteResult> {
  // Flagging off on a staffer is refused here too: the one rule (`lib/peopleCan`).
  const target = await loadModeratableUser(ctx, actor, userId, {
    kind: 'right',
    permission,
    allowed,
  });
  const field = POSTING_PERMISSION_FIELD[permission];
  // Nothing to change, nothing asked: as the bounty limit answers. The test its undo refuses by too.
  if (rightAlreadyIs(target, permission, allowed)) return unchanged(userId);
  const { reason, defaulted } = reasonFor(given, !allowed, RESTORED_REASON[permission]);

  await ctx.db.patch(userId, { [field]: allowed });
  const actionId = await auditUser(
    ctx,
    actor._id,
    'set_posting_permission',
    userId,
    typed(reason),
    {
      permission,
      allowed,
      // Missing means allowed (D57), so the prior value is always a boolean.
      prev: { allowed: target[field] !== false },
      ...(defaulted ? { reasonDefaulted: true } : {}),
    },
  );
  return personWriteResult(ctx, actor._id, userId, actionId);
}
