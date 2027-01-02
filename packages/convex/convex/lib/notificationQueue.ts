/**
 * The actor-triggered half of the notification queue (A08 / D169): enqueue with a settle window,
 * re-read the trigger at flush, and only then build the payload the inbox stores.
 *
 * ## Why every producer goes through here
 *
 * A misclick is a normal thing to do — thumb the wrong hazard, notice, click again to undo. Until A08
 * the thumb inserted a `notifications` row on the spot and the undo could not recall it, so the
 * author was told someone found their report helpful, by someone who no longer does. Now every
 * actor-triggered notification sits in `notificationQueue` for `SETTLE_MS` and the flush asks *"is
 * this still true?"* before it delivers — re-reading the rating, the comment, the hazard's phase, the
 * flag's verdict, the bounty's status.
 *
 * **Re-check at send rather than cancel at undo.** Canceling means every undo path — retract a
 * thumb, flip a verdict, delete a comment, hide a report — has to know the queue exists and find
 * the right row; miss one and a phantom notification ships. Re-check is one place, it covers paths
 * nobody thought of, and it covers content that vanished for reasons that were never an "undo".
 *
 * ## Coalescing
 *
 * Rows key on `(recipient, target, kind)`, so five thumbs inside a minute become one *"5 people found
 * this helpful"* rather than five rows. The ids accumulate on the `trigger` and each is re-verified at
 * flush individually: helpful → unhelpful → helpful inside one window is one row whose actor still
 * reads `helpful` ⇒ exactly one notification; helpful → unhelpful drops out of the list, and a list
 * with nobody left on it drops the row.
 *
 * The report-audience buckets (`favorite` / `digest` / `great`) live in `notifications.ts` — they
 * predate this and carry no trigger; their re-check is the recipient's eligibility, which every row
 * gets in the flush.
 */

import {
  type BountyNear,
  deviceCredit,
  type HazardLifecyclePhase,
  hazardLifecyclePhase,
  isPassageMarker,
  NOTIFICATION_PREF_KEY_FOR,
  NOTIFICATIONS_DELIVERY_BATCH,
  type NotificationType,
  type RequestKind,
} from '@skating/core';
import type { Infer } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { canReceiveNotifications } from './auth';
import { standingOn, type VerdictTargetType } from './contentVerdicts';
import { DOC_MAX } from './readBudget';
import { loadBlockedAuthorIds } from './reportVisibility';
import { isSeedProfile, seedSideOf } from './seedPeople';
import { isUndone } from './undoRows';
import type { notificationTrigger } from './validators';

export type NotificationTrigger = Infer<typeof notificationTrigger>;
export type ActorQueueKind = NotificationTrigger['kind'];

/**
 * The `notifications.type` each actor kind flushes to — and therefore the pref toggle it gates on.
 * Derived here rather than passed by each producer: the pair is a fact about the kind, and a producer
 * that could spell it differently is a producer that could gate on the wrong toggle and hand the
 * resolver a payload its type doesn't parse.
 */
export const TYPE_FOR_KIND: Record<ActorQueueKind, NotificationType> = {
  thumb: 'report_rated',
  corroboration: 'report_rated',
  comment: 'report_commented',
  reply: 'report_commented',
  hazard_lifecycle: 'hazard_confirmation',
  flag_resolved: 'content_flag_resolved',
  bounty_request: 'bounty_request',
  bounty_answered: 'bounty_answered',
  activity: 'activity_detected',
  request_decided: 'moderator_decision',
  alert_retracted: 'moderator_decision',
  content_moderated: 'moderator_decision',
};

/**
 * How long an actor-triggered notification settles before it can send. The founder's instinct was
 * "a few seconds", and a few seconds is the *real* window — a misclick is corrected almost at once.
 * Sixty is what ships anyway because the flush cron ticks once a minute (`crons.ts`), so anything
 * shorter buys nothing measurable: effective latency is 0–60 s either way. Sixty also covers the
 * slower version of the same mistake — reading the hazard properly, realizing you voted wrong,
 * fixing it.
 */
export const SETTLE_MS = 60 * 1000;

/**
 * The zone a recipient with no stored `profiles.timezone` is treated as being in — the pilot default.
 * Read by the digest scheduling (`notifications.ts`) and by the transports when they compose a
 * sentence with a wall-clock time in it (`notificationDelivery.ts`). Lives here, below both, so the
 * two don't have to import each other for one string.
 */
export const DIGEST_TIMEZONE = 'America/New_York';

/**
 * Rows per delivery action (A08 PR 3): the flush chunks the ids it hands to `deliverBatch` to this,
 * so one action's reads and sends stay bounded. Here for the same reason as `DIGEST_TIMEZONE` — the
 * flush (a mutation) and the transports (an action) both read it, and neither should import the
 * other for a number.
 */
export const DELIVERY_BATCH = NOTIFICATIONS_DELIVERY_BATCH;

/** `(recipient, target, kind)` — the collapse-id seed, same shape the report buckets use. */
export function actorCoalesceKey(
  userId: Id<'profiles'>,
  targetId: string,
  kind: ActorQueueKind,
): string {
  return `${userId}:${targetId}:${kind}`;
}

/**
 * Merge a fresh trigger into the one already queued under the same key. Id lists union (so a second
 * thumb inside the window joins the first), scalar state overwrites (a hazard that moved phase twice
 * inside a minute is news about where it *ended up*).
 */
export function mergeTriggers(
  existing: NotificationTrigger,
  incoming: NotificationTrigger,
): NotificationTrigger {
  if (existing.kind !== incoming.kind) return incoming;
  switch (incoming.kind) {
    case 'thumb':
      return existing.kind === 'thumb'
        ? { ...incoming, actorIds: union(existing.actorIds, incoming.actorIds) }
        : incoming;
    case 'corroboration':
      return existing.kind === 'corroboration'
        ? { ...incoming, byReportIds: union(existing.byReportIds, incoming.byReportIds) }
        : incoming;
    case 'comment':
    case 'reply':
      return existing.kind === 'comment' || existing.kind === 'reply'
        ? {
            ...incoming,
            commentIds: union(existing.commentIds, incoming.commentIds),
            actorIds: union(existing.actorIds, incoming.actorIds),
          }
        : incoming;
    case 'bounty_answered':
      return existing.kind === 'bounty_answered'
        ? { ...incoming, reportIds: union(existing.reportIds, incoming.reportIds) }
        : incoming;
    case 'hazard_lifecycle':
      // The phase is scalar (where the pin ended up); the voters who moved it accumulate, so the
      // flush's block check has the whole window's actors to apply it to.
      return existing.kind === 'hazard_lifecycle'
        ? { ...incoming, actorIds: union(existing.actorIds, incoming.actorIds) }
        : incoming;
    case 'flag_resolved':
      return existing.kind === 'flag_resolved'
        ? flagsResolved([
            ...flagDecisions(existing).filter((d) => d.flagId !== incoming.flagId),
            ...flagDecisions(incoming),
          ])
        : incoming;
    case 'bounty_request':
    case 'activity':
    // A decision is scalar: a decline, its undo and a second decline inside one window are news about
    // where it ended up — the latest decision's row, which the re-check holds the message to.
    case 'request_decided':
    case 'alert_retracted':
      return incoming;
    case 'content_moderated': {
      // A Post's reports move one at a time, in one press, and are one message. A comment's is its own.
      const [was, is] = [
        existing.kind === 'content_moderated' ? existing.content : null,
        incoming.content,
      ];
      return was?.type === 'report' && is.type === 'report'
        ? { ...incoming, content: { ...is, ids: union(was.ids, is.ids) } }
        : incoming;
    }
  }
}

type FlagResolved = Extract<NotificationTrigger, { kind: 'flag_resolved' }>;
type FlagDecision = Pick<FlagResolved, 'flagId' | 'resolution'>;

/** Every flag a verdict's trigger stands for, the one it says last. */
function flagDecisions(t: FlagResolved): FlagDecision[] {
  return [...(t.others ?? []), { flagId: t.flagId, resolution: t.resolution }];
}

/**
 * One notice for a person's flags on one thing, decided inside one window (D645; oldest decision
 * first, never none). Something done about it is the news, whichever was decided last; the rest are
 * kept beside it, so a decision undone before the notice goes takes only its own flag's answer away.
 */
function flagsResolved(decided: readonly FlagDecision[]): FlagResolved {
  const said = decided.filter((d) => d.resolution === 'actioned').at(-1) ?? decided.at(-1);
  const others = decided.filter((d) => d !== said);
  return {
    kind: 'flag_resolved',
    ...(said as FlagDecision),
    ...(others.length > 0 ? { others } : {}),
  };
}

function union<T>(a: readonly T[], b: readonly T[]): T[] {
  const out = [...a];
  for (const item of b) if (!out.includes(item)) out.push(item);
  return out;
}

/** How many events a trigger currently represents — the `count` the inbox row will carry. */
export function triggerCount(trigger: NotificationTrigger): number {
  switch (trigger.kind) {
    case 'thumb':
      return trigger.actorIds.length;
    case 'corroboration':
      return trigger.byReportIds.length;
    case 'comment':
    case 'reply':
      return trigger.commentIds.length;
    case 'bounty_answered':
      return trigger.reportIds.length;
    case 'content_moderated':
      return trigger.content.ids.length;
    case 'hazard_lifecycle':
    case 'flag_resolved':
    case 'bounty_request':
    case 'activity':
    case 'request_decided':
    case 'alert_retracted':
      return 1;
  }
}

/**
 * What `settleTrigger` spends in document reads, for the flush's per-transaction tally: the target
 * (report, hazard, bounty, flag, activity), then one read per coalesced id — for a moderator's
 * decision, the decided row (the ask, the drawing, the alert) and then the decision's own audit row,
 * or (a drawing) the one undo row that could name it. Charged whether or not
 * the settle short-circuits before it gets there — a burst is priced by what it *could* read, so
 * the tally is a floor on headroom. Lives beside `settleTrigger` rather than at its call site so a
 * kind whose re-check grows (a second read per id, say) changes both in one place.
 */
export function settleReadCost(trigger: NotificationTrigger): number {
  // A reminder written also reads back through its person's newest bell rows for the invitation's
  // (`dropInvitationBellRows`).
  const bell = trigger.kind === 'activity' && trigger.reminder === true ? INVITE_BELL_READ : 0;
  // Each flag, the stamp of the decision that closed it, and whether that was undone: the undo, whether that
  // was undone in turn, and whether what it's about is down.
  const flags = trigger.kind === 'flag_resolved' ? 5 + 6 * (trigger.others?.length ?? 0) : 0;
  // Each report or comment also reads back through its own decisions, for what its author was told.
  const told = trigger.kind === 'content_moderated' ? triggerCount(trigger) * TOLD_ROWS_READ : 0;
  return 1 + triggerCount(trigger) + flags + bell + told;
}

/**
 * The most bytes `settleTrigger` may read for a row, for the flush's byte guard (B01-5c): checked
 * against the batch's live bytes left before the row is touched, so a batch of heavy re-checks stops
 * and continues instead of reading past its limit and rolling back. A moderator's decision reads the
 * decided row whole — an admit ask can carry a catalog polygon near the document limit — and the
 * decision's audit row: two documents at the limit. Every other kind reads its target whole (one
 * document at the limit); its coalesced ids are small rows (ratings, comments).
 */
export function settleByteCost(trigger: NotificationTrigger): number {
  switch (trigger.kind) {
    case 'request_decided':
    case 'alert_retracted':
      return 2 * DOC_MAX;
    case 'content_moderated':
      // The reports of one Post and their newest decisions: small rows, but for one at the limit.
      return 2 * DOC_MAX;
    case 'activity':
      // A reminder's bell rows read back (small rows, well under one document's limit in all).
      return trigger.reminder === true ? 2 * DOC_MAX : DOC_MAX;
    default:
      return DOC_MAX;
  }
}

/**
 * A report's or comment's newest decisions looked through for the last one its author was told of. Each
 * hide and restore outside a minute leaves one told, so it is in the first few.
 */
export const TOLD_ROWS_READ = 10;

/** How many of a person's newest bell rows a written reminder looks through for the invitation's. */
export const INVITE_BELL_READ = 100;

/**
 * **A watch skate's invitation bell rows, gone** (B09 §5.1), once its evening reminder is written to
 * the bell: the reminder's row then stands alone at the top. Run where the reminder's row is written
 * (the flush), never when it is queued, so a reminder the flush drops (the sheet opened, its last
 * moment passed) leaves the invitation's row where it was. Reads the person's newest
 * {@link INVITE_BELL_READ} rows back to the skate's arrival (nothing older can name it); the
 * reminder's own row is kept.
 */
export async function dropInvitationBellRows(
  ctx: MutationCtx,
  userId: Id<'profiles'>,
  activityId: Id<'gpsActivities'>,
): Promise<void> {
  const activity = await ctx.db.get(activityId);
  const since = activity?._creationTime ?? 0;
  const rows = await ctx.db
    .query('notifications')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .order('desc')
    .take(INVITE_BELL_READ);
  for (const bell of rows) {
    if (bell._creationTime < since) break;
    const payload = bell.payload as { activityId?: unknown; reminder?: unknown } | null;
    if (
      bell.type === 'activity_detected' &&
      payload?.activityId === activityId &&
      payload.reminder !== true
    ) {
      await ctx.db.delete(bell._id);
    }
  }
}

/**
 * Queue an actor-triggered notification for `recipientId`, applying every enqueue-time gate in one
 * place: never self, recipient exists and can receive, the type's toggle is on, and the actor isn't
 * blocked either way (block == mute, Phase 03 — the inbox's read-time filter is a backstop for old
 * rows, not a substitute for this).
 *
 * Returns whether a row was written or bumped. The gates are re-applied at flush — a person can
 * toggle the pref, block the actor, or request deletion inside the window — so this is the cheap
 * early exit, not the guarantee.
 */
export async function enqueueActorNotification(
  ctx: MutationCtx,
  args: {
    recipientId: Id<'profiles'>;
    /** The recipient's profile, when the caller has just read it: not read again. */
    recipient?: Doc<'profiles'>;
    /** The person whose action this is, when there is one — for the self/block gates. */
    actorId?: Id<'profiles'>;
    /** What the coalesce key is scoped to: the report, hazard, bounty, flagged thing, or activity id. */
    targetId: string;
    trigger: NotificationTrigger;
    now?: number;
    /** Override the settle window — the `activity` sweep, for instance, has already waited hours. */
    flushAfter?: number;
  },
): Promise<boolean> {
  const now = args.now ?? Date.now();
  const kind = args.trigger.kind;
  const type = TYPE_FOR_KIND[kind];
  if (args.actorId !== undefined && args.actorId === args.recipientId) return false;
  const recipient =
    args.recipient?._id === args.recipientId ? args.recipient : await ctx.db.get(args.recipientId);
  if (!recipient) return false;
  if (!recipientWants(recipient, type)) return false;
  // What a fake person from the dev seed does tells no one anything (D287): a comment, a thumb, a
  // corroboration, a bounty answer, a hazard vote — whoever the recipient.
  if (await seedSideOf(ctx).isSeed(args.actorId)) return false;
  if (args.actorId !== undefined) {
    const blocked = await loadBlockedAuthorIds(ctx, args.recipientId);
    if (blocked.has(args.actorId)) return false;
  }

  const coalesceKey = actorCoalesceKey(args.recipientId, args.targetId, kind);
  const flushAfter = args.flushAfter ?? now + SETTLE_MS;
  const existing = await coalescingRow(
    ctx,
    coalesceKey,
    now,
    flushAfter,
    // A moderator's press has a whole window of its own to be undone in, so it joins nothing but the
    // rest of itself (a Post's reports, moved at one instant).
    kind === 'content_moderated' ? flushAfter : now,
  );
  if (existing) {
    const trigger = existing.trigger ? mergeTriggers(existing.trigger, args.trigger) : args.trigger;
    await ctx.db.patch(existing._id, {
      trigger,
      count: triggerCount(trigger),
      // The row's due time stays: a burst settles from its *first* event, so a busy report can't be
      // starved of its notification by a stream of later ones each pushing the window out. Only a row
      // still settling, and due no later than this event, is joined (`coalescingRow`) — a row already
      // due delivers what it holds, and the new action starts a row of its own with the whole settle
      // window it was promised (D258: a row's due time and clock are set once).
    });
    return true;
  }
  await ctx.db.insert('notificationQueue', {
    userId: args.recipientId,
    kind,
    type,
    coalesceKey,
    count: triggerCount(args.trigger),
    flushAfter,
    // The row's due clock, set once, here (D258): the freshness rule reads it and nothing moves it.
    firstDueAt: flushAfter,
    createdAt: now,
    trigger: args.trigger,
  });
  return true;
}

/** The queue kinds a moderator's decision enqueues (D285). */
export type ModeratorDecisionTrigger = Extract<
  NotificationTrigger,
  { kind: 'request_decided' | 'alert_retracted' | 'content_moderated' }
>;

/**
 * **Tell a person a moderator's decision** (D285): an ask of theirs approved or declined, a body they
 * drew approved or rejected, their live access alert retracted — through the settle queue, so an undo
 * inside the window drops it (`settleTrigger`). Keyed on the decided row, so one ask, drawing or alert
 * is one message however often it is decided inside a window (the latest decision's).
 *
 * No actor is passed on (as `closeFlag` reasons: a block between the person and the moderator must not
 * swallow an answer), so the self gate is here: the decider is never told their own decision. Every
 * other gate is `enqueueActorNotification`'s — the recipient can receive, wants the type, and is not a
 * fake person from the dev seed. Costs one profile read, one coalesce query and one write; the callers
 * on a heavy path count it in their budget (`siblingCost`).
 */
export function enqueueModeratorDecision(
  ctx: MutationCtx,
  args: {
    recipientId: Id<'profiles'>;
    /** Who decided — never told their own decision. */
    deciderId: Id<'profiles'>;
    trigger: ModeratorDecisionTrigger;
    /** What the message is keyed on, where it isn't the decided row itself: a Post's reports. */
    targetId?: string;
    now?: number;
  },
): Promise<boolean> {
  const { trigger } = args;
  const targetId =
    args.targetId ??
    (trigger.kind === 'alert_retracted'
      ? trigger.accessAlertId
      : trigger.kind === 'content_moderated'
        ? trigger.content.ids[0]
        : (trigger.requestId ?? trigger.waterBodyId));
  if (targetId === undefined || args.recipientId === args.deciderId) {
    return Promise.resolve(false);
  }
  return enqueueActorNotification(ctx, {
    recipientId: args.recipientId,
    targetId,
    trigger,
    ...(args.now !== undefined ? { now: args.now } : {}),
  });
}

/**
 * Active, not departing, not a fake person from the dev seed (D287 — whatever their toggles say), and
 * the type's toggle is on. Shared by enqueue and flush.
 */
export function recipientWants(profile: Doc<'profiles'>, type: NotificationType): boolean {
  if (!canReceiveNotifications(profile)) return false;
  if (isSeedProfile(profile)) return false;
  const key = NOTIFICATION_PREF_KEY_FOR[type];
  // A profile from before the accident alert has no value for it, and it starts on (D503). Every other
  // kind it lacks is one it never asked for.
  return profile.notificationPrefs[key] ?? key === 'accidentReport';
}

// ── Re-check at flush ────────────────────────────────────────────────────────────────────────────

/**
 * The payload an inbox row stores for an actor-triggered notification, built **from the settled
 * trigger** so it only ever names things that were still true at delivery. Parsed back by
 * `lib/notificationResolve.ts`; the two are the boundary that keeps `notifications.payload` typed
 * despite the column being `v.any()`.
 */
export type ActorPayload =
  | {
      kind: 'thumb';
      targetType: 'report' | 'hazard';
      targetId: string;
      actorIds: Id<'profiles'>[];
      count: number;
    }
  | { kind: 'corroboration'; reportId: Id<'reports'>; byReportIds: Id<'reports'>[]; count: number }
  | {
      kind: 'comment';
      reply: boolean;
      reportId: Id<'reports'>;
      commentIds: Id<'comments'>[];
      actorIds: Id<'profiles'>[];
      count: number;
    }
  | { kind: 'hazard_lifecycle'; hazardId: Id<'hazards'>; phase: HazardLifecyclePhase }
  | {
      kind: 'flag_resolved';
      flagId: Id<'contentFlags'>;
      resolution: 'actioned' | 'dismissed';
      /** What was dismissed said a lake cam is back: nothing was "left up". */
      stillOff?: true;
    }
  | {
      kind: 'bounty_request';
      bountyId: Id<'bounties'>;
      waterBodyId: Id<'waterBodies'>;
      requesterId: Id<'profiles'>;
      near?: BountyNear;
    }
  | {
      kind: 'bounty_answered';
      bountyId: Id<'bounties'>;
      waterBodyId: Id<'waterBodies'>;
      reportIds: Id<'reports'>[];
      count: number;
    }
  | {
      kind: 'activity';
      activityId: Id<'gpsActivities'>;
      waterBodyId?: Id<'waterBodies'>;
      startTime: number;
      /**
       * A watch maker's skate (B09 §5.3): its credit and end, and whether it was kept without its
       * track, read from the skate at delivery. Its bell rows go with the skate
       * (`deliveries.dropBellRows`), so nothing here outlives it.
       */
      credit?: string;
      endTime?: number;
      nearOnly?: true;
      /** The evening reminder (B09 §5.1). */
      reminder?: true;
    }
  | {
      kind: 'request_decided';
      /** The ask's kind, or `drawn` for a body the person drew. */
      about: RequestKind | 'drawn';
      /** `merged`: a drawing merged into a known body (B01-5d) — never an ask's outcome. */
      outcome: 'approved' | 'declined' | 'rejected' | 'merged';
      /**
       * The lake: an admit's new body, an ask's body, the drawing itself — for a merged drawing, the
       * body it was merged into. Absent for a declined admit.
       */
      waterBodyId?: Id<'waterBodies'>;
      /** The moderator's note to the asker (D179) — an ask's only; a drawing's reason is audit-facing. */
      note?: string;
    }
  | { kind: 'alert_retracted'; accessAlertId: Id<'accessAlerts'>; waterBodyId: Id<'waterBodies'> }
  | {
      kind: 'content_moderated';
      about: 'report' | 'comment';
      outcome: 'hidden' | 'removed' | 'restored';
      /** The report, or the one the comment is on. */
      reportId: Id<'reports'>;
      waterBodyId: Id<'waterBodies'>;
      /** How many of a Post's reports it happened to. */
      count: number;
    };

/**
 * Re-read a settled trigger and return the payload to deliver, or `null` to drop the row (A08 §5.2). The
 * table of "deliver only if" per kind is the whole contract:
 *
 * | kind | still true when |
 * |---|---|
 * | thumb | the target is visible and ≥1 listed actor still has a `helpful` rating on it |
 * | corroboration | your report is visible and ≥1 corroborating report still is |
 * | comment / reply | the report is visible and ≥1 listed comment still exists, visible, unblocked |
 * | hazard_lifecycle | the hazard is visible, its phase is still the one that triggered this, and ≥1 listed voter is unblocked |
 * | flag_resolved | the flag's status is still that resolution, or another's the notice stands for still is |
 * | bounty_request | the bounty is still open and the requester is unblocked |
 * | bounty_answered | the bounty is still open and ≥1 listed report still visible |
 * | activity | the activity exists and is still un-linked and un-dismissed |
 * | request_decided (an ask) | the ask is still closed by that decision: its status is the outcome, decided at the decision row's instant |
 * | request_decided (a drawing) | its review is still the outcome, unmerged, and the decision row has not been undone |
 * | request_decided (a drawing merged) | it is still merged away, and the merge's row has not been undone |
 * | alert_retracted | the alert is still retracted by that row: by its actor, at its instant |
 * | content_moderated | it stands somewhere its author hasn't been told of, and no later decision moved it again |
 *
 * `blocked` is the recipient's block set (either direction), loaded once per recipient per tick by
 * the flush; an actor in it drops out of the list exactly as a retracted thumb does. Every kind
 * with an actor applies it here — the enqueue gate only sees the block set as it stood when the
 * action happened, and block == mute has to hold for a block placed inside the window too.
 */
export async function settleTrigger(
  ctx: MutationCtx,
  trigger: NotificationTrigger,
  blocked: ReadonlySet<string>,
  now: number = Date.now(),
): Promise<ActorPayload | null> {
  switch (trigger.kind) {
    case 'thumb': {
      const visible = await targetVisible(ctx, trigger.targetType, trigger.targetId);
      if (!visible) return null;
      const actorIds: Id<'profiles'>[] = [];
      for (const actorId of trigger.actorIds) {
        if (blocked.has(actorId)) continue;
        const rating = await ctx.db
          .query('reportRatings')
          .withIndex('by_rater_target', (q) =>
            q
              .eq('raterId', actorId)
              .eq('targetType', trigger.targetType)
              .eq('targetId', trigger.targetId),
          )
          .first();
        if (rating?.verdict === 'helpful') actorIds.push(actorId);
      }
      if (actorIds.length === 0) return null;
      return {
        kind: 'thumb',
        targetType: trigger.targetType,
        targetId: trigger.targetId,
        actorIds,
        count: actorIds.length,
      };
    }
    case 'corroboration': {
      const report = await ctx.db.get(trigger.reportId);
      if (report?.moderationStatus !== 'visible') return null;
      const byReportIds: Id<'reports'>[] = [];
      for (const id of trigger.byReportIds) {
        const by = await ctx.db.get(id);
        if (by?.moderationStatus === 'visible' && !blocked.has(by.authorId)) byReportIds.push(id);
      }
      if (byReportIds.length === 0) return null;
      return {
        kind: 'corroboration',
        reportId: trigger.reportId,
        byReportIds,
        count: byReportIds.length,
      };
    }
    case 'comment':
    case 'reply': {
      const report = await ctx.db.get(trigger.reportId);
      if (report?.moderationStatus !== 'visible') return null;
      const commentIds: Id<'comments'>[] = [];
      const actorIds: Id<'profiles'>[] = [];
      for (const id of trigger.commentIds) {
        const comment = await ctx.db.get(id);
        if (comment?.moderationStatus !== 'visible') continue;
        if (blocked.has(comment.authorId)) continue;
        // A departed author's comment is redacted, not deleted — still a comment, still theirs.
        commentIds.push(id);
        if (!actorIds.includes(comment.authorId)) actorIds.push(comment.authorId);
      }
      if (commentIds.length === 0) return null;
      return {
        kind: 'comment',
        reply: trigger.kind === 'reply',
        reportId: trigger.reportId,
        commentIds,
        actorIds,
        count: commentIds.length,
      };
    }
    case 'hazard_lifecycle': {
      const hazard = await ctx.db.get(trigger.hazardId);
      if (hazard?.moderationStatus !== 'visible') return null;
      // A merged-away pin is a tombstone; its lifecycle is no longer the one the author is watching.
      if (hazard.mergedIntoHazardId !== undefined) return null;
      const phase = hazardLifecyclePhase(
        {
          status: hazard.status,
          healingState: hazard.healingState ?? 'none',
          confirmCount: hazard.confirmCount,
        },
        isPassageMarker(hazard.type),
      );
      if (phase !== trigger.phase) return null;
      // The phase is a consensus, but the notification is still "someone's vote moved your pin":
      // if everyone who voted inside the window is now blocked, it's muted like their thumbs are.
      if (!trigger.actorIds.some((actorId) => !blocked.has(actorId))) return null;
      return { kind: 'hazard_lifecycle', hazardId: trigger.hazardId, phase };
    }
    case 'flag_resolved': {
      const standing: FlagDecision[] = [];
      const saidBack = new Set<Id<'contentFlags'>>();
      for (const decided of flagDecisions(trigger)) {
        const flag = await ctx.db.get(decided.flagId);
        if (flag?.status === decided.resolution && !(await decisionUndone(ctx, flag))) {
          standing.push(decided);
          if (flag.reason === 'its_back') saidBack.add(flag._id);
        }
      }
      if (standing.length === 0) return null;
      const { flagId, resolution } = flagsResolved(standing);
      const stillOff = resolution === 'dismissed' && saidBack.has(flagId);
      return { kind: 'flag_resolved', flagId, resolution, ...(stillOff && { stillOff }) };
    }
    case 'bounty_request': {
      const bounty = await ctx.db.get(trigger.bountyId);
      if (bounty?.status !== 'open') return null;
      if (blocked.has(trigger.requesterId)) return null;
      return {
        kind: 'bounty_request',
        bountyId: trigger.bountyId,
        waterBodyId: trigger.waterBodyId,
        requesterId: trigger.requesterId,
        ...(trigger.near !== undefined ? { near: trigger.near } : {}),
      };
    }
    case 'bounty_answered': {
      const bounty = await ctx.db.get(trigger.bountyId);
      // Still open means the requester hasn't ruled yet — the one state where "a report came in,
      // mark it helpful" is actionable. Fulfilled inside the window means they already did.
      if (bounty?.status !== 'open') return null;
      const reportIds: Id<'reports'>[] = [];
      for (const id of trigger.reportIds) {
        const report = await ctx.db.get(id);
        if (report?.moderationStatus === 'visible' && !blocked.has(report.authorId))
          reportIds.push(id);
      }
      if (reportIds.length === 0) return null;
      return {
        kind: 'bounty_answered',
        bountyId: trigger.bountyId,
        waterBodyId: trigger.waterBodyId,
        reportIds,
        count: reportIds.length,
      };
    }
    case 'activity': {
      // An evening reminder past its last moment (a stalled queue) is dropped, never sent late.
      if (trigger.sendBy !== undefined && now >= trigger.sendBy) return null;
      const activity = await ctx.db.get(trigger.activityId);
      if (!activity) return null;
      if (activity.linkedReportId !== undefined || activity.promptState === 'dismissed')
        return null;
      // A watch skate whose sheet its owner already opened needs no nudge (B09 §5.1).
      if (activity.sheetOpenedAt !== undefined) return null;
      const credit = deviceCredit(activity.provider, activity.deviceModel);
      return {
        kind: 'activity',
        activityId: trigger.activityId,
        ...(activity.waterBodyId !== undefined ? { waterBodyId: activity.waterBodyId } : {}),
        startTime: activity.startTime,
        ...(credit !== null ? { credit } : {}),
        ...(credit !== null && activity.endTime !== undefined ? { endTime: activity.endTime } : {}),
        ...(credit !== null && activity.path === undefined ? { nearOnly: true as const } : {}),
        ...(trigger.reminder === true ? { reminder: true as const } : {}),
      };
    }
    case 'request_decided':
      if (trigger.requestId !== undefined) {
        // An ask is never merged: only a drawing is.
        return trigger.outcome === 'merged'
          ? null
          : settleAskDecision(ctx, trigger.requestId, trigger.outcome, trigger.actionId);
      }
      if (trigger.waterBodyId === undefined) return null;
      return trigger.outcome === 'merged'
        ? settleDrawnMerge(ctx, trigger.waterBodyId, trigger.actionId)
        : settleDrawnDecision(ctx, trigger.waterBodyId, trigger.outcome, trigger.actionId);
    case 'alert_retracted': {
      const alert = await ctx.db.get(trigger.accessAlertId);
      const action = await ctx.db.get(trigger.actionId);
      // Still retracted by this row: an undo (`unretract_access_alert`) puts it back, and a later
      // retraction is another row, with its own message.
      if (
        !alert ||
        !action ||
        alert.status !== 'retracted' ||
        alert.retractedAt !== action.createdAt ||
        alert.retractedByUserId !== action.actorId
      ) {
        return null;
      }
      return {
        kind: 'alert_retracted',
        accessAlertId: trigger.accessAlertId,
        waterBodyId: alert.waterBodyId,
      };
    }
    case 'content_moderated':
      return settleContentModerated(ctx, trigger);
  }
}

/**
 * Whether the decision that closed a flag was undone. Its undo reopens a much-flagged thing's flags a page
 * at a time (D717), so for some seconds a flag can still be closed by a decision nobody stands by: its
 * sender hears nothing of that one. By the stamp on its Inbox member; a flag without one is as its status
 * says. An undo undone again is no undo, and a flag acted on is answered for as long as what it's about is
 * down, whichever takedown that is by now.
 */
async function decisionUndone(ctx: MutationCtx, flag: Doc<'contentFlags'>): Promise<boolean> {
  const member = await ctx.db
    .query('inboxItemMembers')
    .withIndex('by_source', (q) => q.eq('sourceTable', 'contentFlags').eq('sourceId', flag._id))
    .first();
  const actionId = member?.closedByActionId;
  if (actionId === undefined || !(await isUndone(ctx, actionId))) return false;
  if (flag.status !== 'actioned') return true;
  return (await standingOn(ctx, flag.targetType as VerdictTargetType, flag.targetId)) === null;
}

/**
 * **Where a person's report or comment stands, if they haven't been told** (D689). What they were last told
 * is kept on the decision it was told of (`metadata.authorTold`); before the first, they know it as up. So a
 * hide undone before its notice goes tells nobody, and one put back later is told only if the hide was.
 *
 * Each press has its own row and its own window (`at` is its instant), so what somebody moved again since
 * is left to that later press: a row never speaks for a decision that could still be undone in its minute.
 *
 * Its author's own deletion outlives a decision: nothing is said of what they took back themselves. Nor of a
 * comment while the report it's on is down, whose page shows neither: that one is kept as owed on the comment
 * (`noticeOwedAt`), and asked again when the report is back ({@link tellOwedComments}).
 */
async function settleContentModerated(
  ctx: MutationCtx,
  { content, at }: Extract<NotificationTrigger, { kind: 'content_moderated' }>,
): Promise<ActorPayload | null> {
  const news: {
    decision: Doc<'moderationActions'>;
    status: Doc<'reports'>['moderationStatus'];
    reportId: Id<'reports'>;
    commentId?: Id<'comments'>;
  }[] = [];
  for (const id of content.ids) {
    const doc = await ctx.db.get(id);
    if (!doc || doc.authorDeletedAt !== undefined) continue;
    const decisions = await ctx.db
      .query('moderationActions')
      .withIndex('by_target', (q) => q.eq('targetType', content.type).eq('targetId', id))
      .order('desc')
      .take(TOLD_ROWS_READ);
    const decision = decisions.find(
      ({ metadata: m }) => m?.newStatus !== undefined && m.newStatus !== m.priorStatus,
    );
    if (decision === undefined || decision.createdAt > at) continue;
    const told = decisions.find((d) => d.metadata?.authorTold !== undefined)?.metadata?.authorTold;
    if (doc.moderationStatus === (told ?? 'visible')) continue;
    news.push({
      decision,
      status: doc.moderationStatus,
      ...('reportId' in doc
        ? { reportId: doc.reportId, commentId: doc._id }
        : { reportId: doc._id }),
    });
  }
  const first = news[0];
  const report = first ? await ctx.db.get(first.reportId) : null;
  if (!first || !report) return null;
  if (content.type === 'comment' && report.moderationStatus !== 'visible') {
    for (const { commentId } of news) {
      if (commentId !== undefined) await ctx.db.patch(commentId, { noticeOwedAt: at });
    }
    return null;
  }
  // One press leaves its reports in one place (`moderateReport`): what is said holds for every one counted.
  const said = news.filter((n) => n.status === first.status);
  for (const { decision, status } of said) {
    await ctx.db.patch(decision._id, {
      metadata: { ...decision.metadata, authorTold: status },
    });
  }
  return {
    kind: 'content_moderated',
    about: content.type,
    outcome: first.status === 'visible' ? 'restored' : first.status,
    reportId: first.reportId,
    waterBodyId: report.waterBodyId,
    count: said.length,
  };
}

/** Comments one transaction tells of at most: each reads its author and the queue, and writes a row. */
export const OWED_COMMENTS = 50;

/** Whether anybody is owed a word on a comment of theirs on this report. */
export async function owesComments(ctx: MutationCtx, reportId: Id<'reports'>): Promise<boolean> {
  return (await owedOn(ctx, reportId, 1)).length > 0;
}

const owedOn = (ctx: MutationCtx, reportId: Id<'reports'>, n: number) =>
  ctx.db
    .query('comments')
    .withIndex('by_report_owed', (q) => q.eq('reportId', reportId).gt('noticeOwedAt', 0))
    .take(n);

/**
 * **A report is back, so the authors of comments on it are told what they weren't while it was down**: each
 * through the queue and its minute, as if pressed now, so a report taken down again inside it is silent again
 * and owes them still. Where the comment stands is read at the settle: one put back to what its author knew
 * says nothing. Answers whether more are waiting.
 */
export async function tellOwedComments(
  ctx: MutationCtx,
  reportId: Id<'reports'>,
  now: number,
): Promise<boolean> {
  const report = await ctx.db.get(reportId);
  if (report?.moderationStatus !== 'visible') return false;
  const owed = await owedOn(ctx, reportId, OWED_COMMENTS);
  for (const comment of owed) {
    await ctx.db.patch(comment._id, { noticeOwedAt: undefined });
    await enqueueActorNotification(ctx, {
      recipientId: comment.authorId,
      targetId: comment._id,
      trigger: {
        kind: 'content_moderated',
        at: now,
        content: { type: 'comment', ids: [comment._id] },
      },
      now,
    });
  }
  return owed.length === OWED_COMMENTS;
}

/**
 * An ask's decision, if it still stands: the ask's status is the outcome and it was decided at the
 * decision row's instant — the undo's own test (`requestDecisionRefusal`). A reopen clears both; a
 * decision since has its own instant, and its own message.
 */
async function settleAskDecision(
  ctx: MutationCtx,
  requestId: Id<'waterBodyRequests'>,
  outcome: 'approved' | 'declined' | 'rejected',
  actionId: Id<'moderationActions'>,
): Promise<ActorPayload | null> {
  const request = await ctx.db.get(requestId);
  const action = await ctx.db.get(actionId);
  if (!request || !action || request.status !== outcome) return null;
  if (request.decidedAt !== action.createdAt) return null;
  const waterBodyId = request.admittedWaterBodyId ?? request.waterBodyId;
  const note = request.decisionNote?.trim();
  return {
    kind: 'request_decided',
    about: request.kind,
    outcome,
    ...(waterBodyId !== undefined ? { waterBodyId } : {}),
    ...(note ? { note } : {}),
  };
}

/**
 * A drawing's review, if it still stands: the body is still reviewed as the outcome, not merged away,
 * and the review's row has not been undone (`return_to_review` names it). A drawing keeps no review
 * instant of its own, so the undo row is the fact read; a review since is another row, with its own
 * message.
 */
async function settleDrawnDecision(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  outcome: 'approved' | 'declined' | 'rejected',
  actionId: Id<'moderationActions'>,
): Promise<ActorPayload | null> {
  if (outcome === 'declined') return null;
  const body = await ctx.db.get(waterBodyId);
  if (!body || body.reviewStatus !== outcome || body.dedupStatus === 'merged') return null;
  const undone = await ctx.db
    .query('moderationActions')
    .withIndex('by_undoes', (q) => q.eq('undoesActionId', actionId))
    .first();
  if (undone !== null) return null;
  return { kind: 'request_decided', about: 'drawn', outcome, waterBodyId };
}

/**
 * A drawing's merge into a known body (B01-5d), if it still stands: the drawing is still merged away
 * (`dedupStatus: 'merged'`, whatever its review — in review or approved before, R10-B) and the merge's row has
 * not been undone (the unmerge's `unmerge_waterbody` names it). An unmerge inside the window drops the
 * message; a merge made again is another row, with its own. The message names the body it was merged
 * into, so the tap lands on the lake the drawing's reports moved to.
 */
async function settleDrawnMerge(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  actionId: Id<'moderationActions'>,
): Promise<ActorPayload | null> {
  const body = await ctx.db.get(waterBodyId);
  // Still merged away (its review status is the merge's `merged` for a drawing in review, or still
  // `approved` for one approved before, R10-B); the merge's own row decides the rest.
  if (body?.dedupStatus !== 'merged' || body.mergedIntoId === undefined) return null;
  const undone = await ctx.db
    .query('moderationActions')
    .withIndex('by_undoes', (q) => q.eq('undoesActionId', actionId))
    .first();
  if (undone !== null) return null;
  return {
    kind: 'request_decided',
    about: 'drawn',
    outcome: 'merged',
    waterBodyId: body.mergedIntoId,
  };
}

/** Moderation-visible, for the two thumb-able target tables. */
async function targetVisible(
  ctx: MutationCtx,
  targetType: 'report' | 'hazard',
  targetId: string,
): Promise<boolean> {
  const id = ctx.db.normalizeId(targetType === 'report' ? 'reports' : 'hazards', targetId);
  if (!id) return false;
  const doc = await ctx.db.get(id);
  return doc?.moderationStatus === 'visible';
}

/**
 * How long a notification stays worth sending (D258): **twelve hours from when its row first fell
 * due.** Past that it is expired — deleted, counted, never delivered — because every notification is
 * about a moment (a report near you, a thumb, a comment), and one that lands a day late reads as news.
 *
 * **The clock is the row's, set once when the row is written, and nothing moves it** (`firstDueAt`) —
 * not a failure, not a retry, not a later event — **and neither does its due time**: a later event
 * joins a row only while that row is still settling and due no later than the event would be alone
 * (`coalescingRow`), so it is delivered with the row, never later than alone, and the row's window
 * covers it. An event that arrives once a row is due or parked, or that would be due earlier than the
 * row (a digest for a recipient who has since changed zone), starts a row of its own. So an old row can never make a fresh event
 * expire early, and a fresh event can never make an old row look fresh. The rule applies to every
 * row, so a flush that was down for a day expires its backlog rather than sending yesterday as today.
 */
export const NOTIFICATION_FRESH_MS = 12 * 60 * 60 * 1000;

/**
 * A row's due clock. Every row written since D258 carries it (`firstDueAt`). A row written before
 * carries none, and is read by the earliest clock it does carry — its `createdAt` for an actor row
 * (whose `flushAfter` a later event could push out), its `flushAfter` for a report notice (which only
 * ever moved earlier) — so an old row is never read as fresher than it is. Such a row never takes a
 * new event (`coalescingRow`): a fresh event gets a row and a clock of its own, so it can never expire
 * with the old one. The first failure stamps the old clock onto the row, so it never moves after —
 * and since that clock has started, the row is still never joined.
 *
 * (Why not a one-time backfill instead: it could only stamp the same guess — an actor row's first due
 * time was overwritten by the old "a due row takes the incoming deadline" rule — and until it finished
 * the code would need this branch anyway. Old rows drain within a day; the branch costs nothing after.)
 */
export function dueClockOf(
  row: Pick<Doc<'notificationQueue'>, 'flushAfter' | 'firstDueAt' | 'createdAt' | 'trigger'>,
): number {
  if (row.firstDueAt !== undefined) return row.firstDueAt;
  return row.trigger !== undefined ? row.createdAt : row.flushAfter;
}

/** Whether a queue row is past its freshness window — expired rather than delivered. */
export function isStaleQueueRow(
  row: Pick<Doc<'notificationQueue'>, 'flushAfter' | 'firstDueAt' | 'createdAt' | 'trigger'>,
  now: number,
): boolean {
  return now - dueClockOf(row) > NOTIFICATION_FRESH_MS;
}

/**
 * The row a new event due at `dueAt` may coalesce into (D258): same key, not parked, **its clock not
 * yet started** (`firstDueAt` after `now`), **still settling** (due after `now`), and due **no later
 * than the event** — so joining moves neither the row's due time nor its clock, and never delivers the
 * event later than it would have been alone. A row already due, parked, failed or from before D258
 * keeps only what it holds; the event gets its own row.
 */
export function coalescingRow(
  ctx: MutationCtx,
  coalesceKey: string,
  now: number,
  dueAt: number,
  /** Joins only a row due at this instant or after; the event's own `dueAt` for one of the same press. */
  dueFrom = now,
): Promise<Doc<'notificationQueue'> | null> {
  return ctx.db
    .query('notificationQueue')
    .withIndex('by_coalesce_parked', (q) =>
      q.eq('coalesceKey', coalesceKey).eq('parkedAt', undefined),
    )
    .filter((q) =>
      q.and(
        // The row's clock has not started. Not a row from before D258 (no clock of its own — absent
        // sorts below every number): its only clock is an old one (`dueClockOf`), and a fresh event on
        // it would expire with it, undelivered. Nor one that has failed: a failure moves its due time
        // just past its run's cutoff (`recordQueueFailure`), so it can read as still settling to an
        // event at that cutoff, while its clock — stamped onto a pre-D258 row by that same failure —
        // stays where it first fell due.
        q.gt(q.field('firstDueAt'), now),
        q.gt(q.field('flushAfter'), now),
        q.gte(q.field('flushAfter'), dueFrom),
        q.lte(q.field('flushAfter'), dueAt),
      ),
    )
    .first();
}
