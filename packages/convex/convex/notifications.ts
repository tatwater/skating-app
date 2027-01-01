/**
 * The notification pipeline: the coalescing queue, its flush, and — since A08 — the inbox that reads
 * the result.
 *
 * ## The queue (Phase 04, decision #4; widened in A08 / D169)
 *
 * Every notification the app sends is first a `notificationQueue` row, and `flushNotificationQueue`
 * is the **only** thing that writes `notifications`. Two families of rows:
 *
 * - **Report-audience buckets**, enqueued by `reports.create` for each candidate recipient — one row
 *   per (user, body, kind): **favorite** (`favorite_report`, any distance, default on), **digest**
 *   (`nearby_report_digest`, opt-in, rolled up to the next 8pm), **great** (`great_report_nearby`,
 *   opt-in, a `great` report within X₂), **thin** (`thin_ice_report`, opt-in, a report thin
 *   throughout within X₁ of someone who asked for thin ice, D502). A row *bumps* `count`/`latestReportId` instead of stacking,
 *   keeping the earliest `flushAfter`, so two reports on one lake become one "2 new reports".
 *   **Whether the ice was thin is asked at the flush** (`settleReportNotice`), of the reports as they
 *   read by then: an edit inside the window corrects what is queued, and never starts a notice.
 *   **accident** rows (`accident_report`, on by default) are `accidentAlerts`' to decide and enqueue: one
 *   a person for one accident, in place of the others for that report (D503).
 * - **Actor-triggered rows** — thumbs, corroborations, comments, hazard lifecycle changes, flag
 *   verdicts, bounties — enqueued through `lib/notificationQueue.ts` with a short settle window and
 *   a `trigger` the flush re-reads. A misclick undone inside the window never sends; see that module.
 *
 * `coalesceKey` seeds the eventual push collapse-id / tag.
 *
 * ## The inbox (A08 / D167)
 *
 * `list`, `unreadCount` and `markRead` are the read path both clients share. Before A08 nothing in the
 * app could read a notification: six types were being generated and had never been seen — "push
 * delivery deferred, lands an in-app row" was true and the row was landfill. The rule from here on
 * is that a type may not exist without a producer *and* a place it renders (D168).
 *
 * **Scaling seam (decision #2):** digest/great eligibility is a per-user polygon test against that
 * viewer's cached drive-time bands, so there's no index to look recipients up by — it means walking
 * profiles. A01 moved that walk out of `reports.create` and into a **scheduled, self-continuing paged
 * job** (`fanOutNearbyNotifications`), so the write path no longer scales with user count. Making the
 * walk itself unnecessary — a reverse reach index — is designed in the A08 plan (Workstream 4) and
 * deliberately unbuilt until ~1,000 profiles make it worth a second writer to keep in sync.
 */

import {
  bandForCoord,
  bandWithinRadius,
  type CronReport,
  type CronReportLine,
  changedSomething,
  cronReportOf,
  deliveryOwedUntil,
  isActive,
  isDriveTimeBand,
  memberSubAreaIds,
  NOTIFICATION_TYPES_EVERY_BUILD_KNOWS,
  NOTIFICATIONS_COUNTS,
  NOTIFICATIONS_FLUSH_JOB,
  NOTIFICATIONS_FLUSH_READ_BUDGET,
  NOTIFICATIONS_RETRY_JOB,
  type NotificationTypeCountKey,
  nextZonedHourMs,
  notificationTypeCountKey,
  seenOffIce,
  standingOf,
  thinIceOf,
  viewerDriveTime,
} from '@skating/core';
import { paginationOptsValidator } from 'convex/server';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx, mutation, query } from './_generated/server';
import { addToTickRun, carriedArg, settleOwedRuns } from './cronRuns';
import { accidentAlertState } from './lib/accidentAlerts';
import { failedAttempt } from './lib/attempts';
import { canReceiveNotifications, getCurrentProfile, requireProfile } from './lib/auth';
import { addToNotificationDay, notificationDayOf } from './lib/notificationDays';
import {
  coalescingRow,
  DELIVERY_BATCH,
  DIGEST_TIMEZONE,
  dropInvitationBellRows,
  dueClockOf,
  isStaleQueueRow,
  recipientWants,
  settleByteCost,
  settleReadCost,
  settleTrigger,
  tellOwedComments as tellOwed,
} from './lib/notificationQueue';
import { resolveNotifications } from './lib/notificationResolve';
import { DOC_MAX, traced } from './lib/readBudget';
import {
  affords,
  asItem,
  clearFailure,
  forgetGoneMirrors,
  type ItemBudget,
  MiB,
  mirrorFailure,
  runIsolated,
} from './lib/recurringWork';
import { loadBlockedAuthorIds } from './lib/reportVisibility';
import { takeCapped } from './lib/scan';
import { seedSideOf } from './lib/seedPeople';
import { subAreaDriveCoordFor } from './subAreas';

/**
 * The digest rolls up to 8pm **local** — the hour is the same for everyone, the zone is each
 * recipient's own (`profiles.timezone`, written by the clients on app open; A08 §3). True-sunset timing
 * was considered and dropped: sunset in Vermont is ~16:20 in early January and ~20:30 in late June,
 * so a digest that tracked it would arrive mid-workday at exactly the point in the season when
 * skating happens. A user with no stored zone gets the pilot default (`DIGEST_TIMEZONE`).
 */
const DIGEST_HOUR = 20;
/** Favorite/great pushes fire after this quiet window so a burst on one lake coalesces into one. */
const DEBOUNCE_MS = 2 * 60 * 1000;
/** How long a notice waits at a time for its report's accident alert to be decided: the next tick or so. */
const ACCIDENT_HOLD_MS = 30 * 1000;

type QueueKind = Doc<'notificationQueue'>['kind'];
type NotificationType = Doc<'notificationQueue'>['type'];

/**
 * The reports a notice remembers, at most: the newest. Far past what one lake gets inside the two-minute
 * window; past it the notice still counts every report, and is judged on these.
 */
export const REPORT_NOTICE_IDS = 20;

/**
 * The reports a mark remembers, at most: the newest. More than one, so when the newest is corrected or
 * taken down the lake keeps the mark another still earns; few, since the bell reads them back.
 */
export const MARK_REPORT_IDS = 5;

/** Two lists of a mark's reports as one: the newer first, each once, at most {@link MARK_REPORT_IDS}. */
const markIds = (
  newer: readonly Id<'reports'>[] = [],
  older: readonly Id<'reports'>[] = [],
): Id<'reports'>[] => [...new Set([...newer, ...older])].slice(0, MARK_REPORT_IDS);

/**
 * Under 2″, or through in one or two pokes, with nothing thicker in the report (D502): the line the alerts
 * turn on. The warning on a card is the wider one, so a report of 2–3″ or of 5″ with an inch at the inlet
 * carries it, and is news like any other.
 */
const isThin = (r: Pick<Doc<'reports'>, 'iceThickness'>): boolean =>
  thinIceOf(r.iceThickness)?.throughout === true;

/** Upsert a coalescing queue row for `(user, body, kind)` — bump an existing pending row, else insert. */
export async function enqueueReportNotice(
  ctx: MutationCtx,
  params: {
    userId: Id<'profiles'>;
    waterBodyId: Id<'waterBodies'>;
    reportId: Id<'reports'>;
    kind: QueueKind;
    type: NotificationType;
    flushAfter: number;
    now: number;
    /**
     * When the report itself was created — what "newest" is decided by (D258), never when this
     * enqueue ran: a fan-out page for an older report can land after a newer report's.
     */
    reportAt: number;
    /** A digest's report that carries the thin-ice warning (D502): its lake is marked. */
    thinIce?: boolean;
    /** A digest's report of someone going through (D503): its lake is marked, and listed first. */
    accident?: boolean;
  },
): Promise<void> {
  const coalesceKey = `${params.userId}:${params.waterBodyId}:${params.kind}`;
  // Only a row still settling, never one already due or parked (D258): see `coalescingRow`.
  const existing = await coalescingRow(ctx, coalesceKey, params.now, params.flushAfter);
  const isDigest = params.kind === 'digest';
  const joinMark = (ids: Id<'reports'>[] | undefined, newer: boolean) =>
    newer ? markIds([params.reportId], ids) : markIds(ids, [params.reportId]);
  /** A digest row's marks: the newest of its reports that carry each. */
  const marks = (row: Partial<Doc<'notificationQueue'>>, newer: boolean) => ({
    ...(params.thinIce ? { thinReportIds: joinMark(row.thinReportIds, newer) } : {}),
    ...(params.accident ? { accidentReportIds: joinMark(row.accidentReportIds, newer) } : {}),
  });
  if (existing) {
    // The row links its newest report by the report's own time, so a late-arriving older report is
    // counted but never replaces a newer one (D258). A row with no `latestAt` takes it, as it did.
    const newer = existing.latestAt === undefined || params.reportAt >= existing.latestAt;
    await ctx.db.patch(existing._id, {
      count: existing.count + 1,
      ...(newer ? { latestReportId: params.reportId, latestAt: params.reportAt } : {}),
      ...(isDigest
        ? marks(existing, newer)
        : { reportIds: [...noticeReportIds(existing), params.reportId].slice(-REPORT_NOTICE_IDS) }),
    });
    return;
  }
  await ctx.db.insert('notificationQueue', {
    userId: params.userId,
    waterBodyId: params.waterBodyId,
    kind: params.kind,
    type: params.type,
    coalesceKey,
    latestReportId: params.reportId,
    latestAt: params.reportAt,
    ...(isDigest ? marks({}, true) : { reportIds: [params.reportId] }),
    count: 1,
    flushAfter: params.flushAfter,
    // The row's due clock, set once, here (D258).
    firstDueAt: params.flushAfter,
    createdAt: params.now,
  });
}

/** The reports a queued notice is judged on: its own list, or the one report a row from before it names. */
function noticeReportIds(row: Doc<'notificationQueue'>): Id<'reports'>[] {
  return row.reportIds ?? (row.latestReportId !== undefined ? [row.latestReportId] : []);
}

/**
 * Queue rows scanned per flush *transaction* — see `flushNotificationQueue`. A safety bound, not a
 * throughput bound: a full batch schedules its own continuation, so a backlog drains in seconds
 * across several transactions rather than one batch per cron minute. Sized from the read budget
 * below: an actor row costs ~4 + N reads (row, target, one per coalesced id, its delete, plus the
 * recipient's profile and block set amortised), so 250 survives a window that coalesced a dozen
 * thumbs onto one row. The 1,000 it replaced was sized when every row cost two reads and sat at the
 * ceiling with zero coalescing.
 */
export const FLUSH_BATCH_CAP = 250;

/**
 * Document reads one flush transaction spends before it stops and hands the rest to its continuation.
 * Convex fails a function past 4,096 reads (`lib/scan.ts`), and the tally below is an estimate that
 * can't see inside every helper, so this leaves it a wide margin. The cap above bounds the *scan*;
 * this bounds the *work*, which is what actually varies — a digest user with forty lakes reporting,
 * a report with thirty thumbs in a minute.
 */
export const FLUSH_READ_BUDGET = NOTIFICATIONS_FLUSH_READ_BUDGET;

/** Profiles classified per scheduled fan-out page. Each costs a band test + at most three queue
 *  upserts (and, for someone thin ice would go to, one look at their favorites), so a few hundred sits far inside a mutation's budget with room for the upserts. */
const FANOUT_PAGE_SIZE = 200;

/**
 * Enqueue the notifications that belong to the report's *own* audience — the people who favorited
 * this lake — and hand the distance-based fan-out to a scheduled job (A01).
 *
 * Called from `reports.create` after insert. Favorites are keyed by
 * `waterBodyFavorites.by_water_body`, so this scans only the handful of people who care about this
 * one lake and stays inside the create transaction.
 *
 * **Why the rest is scheduled.** Digest/great recipients can't be found by an index — each viewer's
 * eligibility is a polygon test against *their* cached drive-time bands — so it means walking
 * profiles. Doing that inline meant `reports.create` scanned **every profile in the app** on every
 * report: an unbounded read inside the app's most important write, which starts failing outright
 * somewhere around a few thousand users. Now it's a paged, self-continuing job. Users can't tell:
 * these notifications were already debounced two minutes (great) or rolled up to 8pm (digest).
 */
export async function enqueueReportNotifications(
  ctx: MutationCtx,
  report: Doc<'reports'>,
  /** The report's body, when the caller already holds it current (a Post's lakes, read once). */
  known?: Doc<'waterBodies'>,
): Promise<void> {
  const now = Date.now();
  // A fake person's report from the dev seed is news to no one (D287): no favorite, digest or great.
  if (await seedSideOf(ctx).isSeed(report.authorId)) return;
  const body = known ?? (await ctx.db.get(report.waterBodyId));
  if (!body) return;

  // 1. Favorites — notify anyone who favorited this body (any distance), default on. A removed body
  // is the one exception (A07b): a takedown must not keep paging the people who favorited it.
  if (standingOf(body).standing === 'removed') return;
  //
  // **The recipient set is built first, then enqueued once per person** (A09 / D175). A bay favorite
  // shares the parent's `waterBodyId`, so this one scan finds the lake's favoriters *and* every
  // bay's; a row is kept only when it names the lake or a bay the report is a member of. Somebody
  // who favorited both Champlain and Malletts Bay — a real case, since the bay fan very plausibly
  // favorited the lake first — must land in the set once: enqueued twice under the same coalesce key
  // they would be told "2 new reports" about one.
  const favorites = await ctx.db
    .query('waterBodyFavorites')
    .withIndex('by_water_body', (q) => q.eq('waterBodyId', report.waterBodyId))
    .collect();
  const members = new Set(memberSubAreaIds(report));
  const recipients = new Set<Id<'profiles'>>();
  for (const fav of favorites) {
    if (fav.userId === report.authorId) continue;
    if (fav.subAreaId !== undefined && !members.has(fav.subAreaId)) continue;
    recipients.add(fav.userId);
  }
  const thin = isThin(report);
  for (const userId of recipients) {
    const user = await ctx.db.get(userId);
    if (!user) continue;
    // One row per person and lake whichever switch wants it: a thin report is a favorite's news too, and
    // what it says and whether it rings are settled at the flush (`settleReportNotice`, D502).
    const type = recipientWants(user, 'favorite_report')
      ? ('favorite_report' as const)
      : thin && recipientWants(user, 'thin_ice_report')
        ? ('thin_ice_report' as const)
        : null;
    if (type === null) continue;
    await enqueueReportNotice(ctx, {
      userId,
      waterBodyId: report.waterBodyId,
      reportId: report._id,
      kind: 'favorite',
      type,
      flushAfter: now + DEBOUNCE_MS,
      now,
      reportAt: report.createdAt,
    });
  }

  // 2–4. Digest, great and thin — scheduled, not inline (see above).
  await ctx.scheduler.runAfter(0, internal.notifications.fanOutNearbyNotifications, {
    reportId: report._id,
  });
}

/**
 * Whether this person's favorites already brought them this report, by the lake or one of its bays: the
 * favorites half's own test, asked of one person. A few rows at most — a person's favorites on one lake.
 */
export async function favoritedReport(
  ctx: MutationCtx,
  userId: Id<'profiles'>,
  report: Doc<'reports'>,
): Promise<boolean> {
  const members = new Set(memberSubAreaIds(report));
  const favorites = await ctx.db
    .query('waterBodyFavorites')
    .withIndex('by_user_water_body_sub_area', (q) =>
      q.eq('userId', userId).eq('waterBodyId', report.waterBodyId),
    )
    .collect();
  return favorites.some((fav) => fav.subAreaId === undefined || members.has(fav.subAreaId));
}

/**
 * One page of the distance-based fan-out (A01): classify up to `FANOUT_PAGE_SIZE` profiles against
 * the report's body, enqueue the digest/great/thin rows they qualify for, and schedule the next page.
 *
 * A report thin throughout is never *great ice reported*, whatever its rating (D502). It goes to the people who
 * asked for thin ice within their digest drive time instead, whatever its rating, and not to one whose
 * favorites already brought it to them. That last is one small indexed read, and only for someone who
 * would otherwise be told.
 *
 * Self-continuing rather than capped, because a cap here would mean quietly not telling someone
 * about ice near them — a silent wrong answer, which is the one outcome worse than a slow one (D5).
 * Bounded per invocation, unbounded in total.
 *
 * The report is re-read each page: it may have been hidden or removed mid-fan-out, and there's no
 * reason to keep notifying people about something no longer on the map.
 */
export const fanOutNearbyNotifications = internalMutation({
  args: { reportId: v.id('reports'), cursor: v.optional(v.string()) },
  handler: async (ctx, { reportId, cursor }) => {
    const now = Date.now();
    const report = await ctx.db.get(reportId);
    if (report?.moderationStatus !== 'visible') return { stopped: 'report_gone' as const };
    if (await seedSideOf(ctx).isSeed(report.authorId)) return { stopped: 'seed_author' as const };
    const body = await ctx.db.get(report.waterBodyId);
    if (!body) return { stopped: 'body_gone' as const };
    // Only an active body is pushed at people (A07b). A report on a machine-shelved body activated it
    // before this ran; what is left here is a `none` ruling, a moderator's dormancy or a removal —
    // none of which "ice near you" should send anyone to. Favorites were already told above: that
    // is a reference surface, and they asked.
    if (!isActive(body)) return { stopped: 'body_not_active' as const };
    // A bay report is banded from the bay's own drive-time coordinate — its best put-in, else its
    // representative point (A09 kickoff call 2) — never from the lake's, whose representative point
    // can sit 30 km from where anyone launches. Resolved once per page, not once per profile.
    const centroid =
      (report.subAreaId === undefined ? null : await subAreaDriveCoordFor(ctx, report.subAreaId)) ??
      body.centroid;

    const thin = isThin(report);
    // Nor is one where someone went through ever great ice (D503), nor what was only looked at (D629).
    const isGreat =
      report.skateQuality === 'great' &&
      !thin &&
      report.accident === undefined &&
      !seenOffIce(report.observedFrom);
    const carriesWarning = thinIceOf(report.iceThickness) !== null;
    const page = await ctx.db
      .query('profiles')
      .paginate({ cursor: cursor ?? null, numItems: FANOUT_PAGE_SIZE });

    // The digest target, resolved once per distinct zone on the page rather than once per profile:
    // `nextZonedHourMs` builds three `Intl.DateTimeFormat`s per call, and a page is 200 profiles in
    // a handful of zones. The fallback is for a stored zone the runtime no longer knows (an ICU change
    // since `setTimezone` validated it): without it one bad string would throw the whole page, and
    // every recipient on it would lose the digest.
    const digestFlushAfterByZone = new Map<string, number>();
    const digestFlushAfterIn = (zone: string): number => {
      let at = digestFlushAfterByZone.get(zone);
      if (at === undefined) {
        try {
          at = nextZonedHourMs(now, DIGEST_HOUR, zone);
        } catch {
          at = nextZonedHourMs(now, DIGEST_HOUR, DIGEST_TIMEZONE);
        }
        digestFlushAfterByZone.set(zone, at);
      }
      return at;
    };

    let enqueued = 0;
    for (const p of page.page) {
      if (p._id === report.authorId || !canReceiveNotifications(p)) continue;
      // From the travel base while it's in force, else home (B03 §11): someone away for the week
      // hears about the ice where they are.
      const { bands, origin } = viewerDriveTime(p, now);
      const band = bandForCoord(centroid, bands, origin);

      if (
        p.notificationPrefs.nearbyReportDigest &&
        isDriveTimeBand(p.allRadiusMinutes) &&
        bandWithinRadius(band, p.allRadiusMinutes)
      ) {
        // Stamped at enqueue, so a person who changes zone between now and 8pm gets this one digest
        // at the old target — coalescing keeps the earliest `flushAfter`, so the failure direction is
        // "slightly early", never "never". Re-resolving every queued row on a profile write would be
        // a lot of machinery for one late-by-an-hour digest.
        await enqueueReportNotice(ctx, {
          userId: p._id,
          waterBodyId: report.waterBodyId,
          reportId: report._id,
          kind: 'digest',
          type: 'nearby_report_digest',
          flushAfter: digestFlushAfterIn(p.timezone ?? DIGEST_TIMEZONE),
          now,
          reportAt: report.createdAt,
          thinIce: carriesWarning,
          accident: report.accident !== undefined,
        });
        enqueued++;
      }

      if (
        isGreat &&
        p.notificationPrefs.greatReportNearby &&
        isDriveTimeBand(p.greatRadiusMinutes) &&
        bandWithinRadius(band, p.greatRadiusMinutes)
      ) {
        await enqueueReportNotice(ctx, {
          userId: p._id,
          waterBodyId: report.waterBodyId,
          reportId: report._id,
          kind: 'great',
          type: 'great_report_nearby',
          flushAfter: now + DEBOUNCE_MS,
          now,
          reportAt: report.createdAt,
        });
        enqueued++;
      }

      if (
        thin &&
        recipientWants(p, 'thin_ice_report') &&
        isDriveTimeBand(p.allRadiusMinutes) &&
        bandWithinRadius(band, p.allRadiusMinutes) &&
        !(await favoritedReport(ctx, p._id, report))
      ) {
        await enqueueReportNotice(ctx, {
          userId: p._id,
          waterBodyId: report.waterBodyId,
          reportId: report._id,
          kind: 'thin',
          type: 'thin_ice_report',
          flushAfter: now + DEBOUNCE_MS,
          now,
          reportAt: report.createdAt,
        });
        enqueued++;
      }
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.notifications.fanOutNearbyNotifications, {
        reportId,
        cursor: page.continueCursor,
      });
    }
    // `cursor` is returned as well as self-scheduled, so the job can also be driven page-by-page
    // from an operator console or a test without re-scanning page one forever.
    return {
      scanned: page.page.length,
      enqueued,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * Drain every queue row whose `flushAfter` has passed into an in-app `notifications` row and delete it
 * (decision #4). Run by the `crons.ts` interval; also directly callable in tests. The payload carries
 * the coalesced `count` + `coalesceKey` (the collapse-id / tag seed) so a later push layer can replace
 * rather than stack.
 *
 * **Favorite / great / thin** rows deliver **one notification per row** (already coalesced per
 * user×body×kind), once their reports have been read back (`settleReportNotice`, D502).
 * **Digest** rows are different (decision #4, refined): the "all nearby" digest is inherently per-user —
 * scoped to *that* user's drive-time bands — so all of a user's due digest rows roll up into **one**
 * `nearby_report_digest` notification whose payload enumerates the bodies ("3 lakes near you have new
 * reports"), instead of one row per lake. Grouping happens *inside* the single digest, not across N of them.
 *
 * ## Batching (A01, reshaped in A08 after the PR #52 review)
 *
 * One transaction scans at most `FLUSH_BATCH_CAP` due rows and spends at most `FLUSH_READ_BUDGET`
 * reads; if either stops it short, it schedules itself again at once, so the cap costs nothing in
 * latency and the cron is only the heartbeat that starts a drain. Rows survive until delivered, so
 * stopping early delays a notification by one transaction rather than losing it — and a backlog too
 * big for one transaction no longer crashes the whole flush and delivers nothing. The cron's own
 * tick can overlap a live chain during a long drain; the two contend on the same `by_flush` prefix
 * and Convex's OCC retries the loser, which then finds the rows gone. Nothing is lost either way — a
 * chain that dies (retries exhausted, logged) is restarted by the next tick — but the overlap is a
 * cost, not a free lunch, and it is bounded at one extra chain per cron minute of backlog.
 *
 * **A digest is assembled from `by_user`, not from the batch.** Every digest row enqueued today is
 * due at the same 8pm, so `by_flush` orders them by creation — the order reports arrived, which
 * interleaves users freely. A user's rows are not contiguous in the scan, and a batch that took its
 * digest from the slice it happened to see would send "2 lakes" now and "1 lake" in the next
 * transaction. So the batch is treated as *which users' digests are due*: the first row seen for a
 * user pulls all of that user's due digest rows through `by_user` (per-user bounded — one row per
 * lake reported in their band today), builds the one digest, and deletes them all. Rows past the cap
 * that the pull reached are delivered now and never show up in a later batch. Never two digests,
 * never a partial one, and nothing re-run.
 *
 * **The budget guard stops between rows, never inside one.** Before each row the tally is checked;
 * past the budget, that row and everything after it are left untouched — no notification, no
 * delete — and the batch ends. Everything the batch *did* deliver is gone, so the untouched rows are
 * at the front of the next scan, with a fresh budget. A digest user can overrun the soft budget by
 * one user's row count, since the size of their digest isn't known until it's read; the margin
 * under the hard limit exists for exactly that. The first row of a batch is exempt from the guard,
 * so every transaction moves the queue and the continuation cannot spin.
 */
export const flushNotificationQueue = internalMutation({
  args: {
    /**
     * This run's cutoff (D258): every pass of a run reads what was due by the moment it started, and
     * a row whose delivery failed is moved just past it — so a run tries each row once.
     */
    cutoff: v.optional(v.number()),
    /**
     * The run's start (B01-8g-2, N4 (b)): handed by the dispatcher (`passesTick`) and carried by every
     * continuation and delivery batch, so their counts reach this tick's run (`cronRuns.addToTickRun`,
     * `exact`). Absent on a call outside the dispatcher.
     */
    tickAt: v.optional(v.number()),
    /**
     * Counts of the tick and the passes before this one while none of them changed anything, so no
     * run was written: summed into the first pass that does, which opens the run with all of them.
     */
    carried: carriedArg,
  },
  handler: (ctx, args): Promise<Omit<FlushResult, 'inserted'> & { cronReport?: CronReport }> =>
    traced('notifications.flushNotificationQueue', args, async () => {
      const now = Date.now();
      // The cron's own tick reads what is due now; a continuation carries its run's cutoff.
      const isTick = args.cutoff === undefined;
      const cutoff = args.cutoff ?? now;
      const { tickAt } = args;
      // Runs whose delivery never reported back stop waiting here (D387), once a tick.
      const settled = isTick ? await settleOwedForDay(ctx, NOTIFICATIONS_FLUSH_JOB, now) : 0;
      // The batch, whole, as one nested transaction — the common path. Only if it fails is each due
      // row delivered alone, so one row that can't be delivered never holds up the rest.
      const batch = await runIsolated<FlushResult>(
        ctx,
        internal.notifications.flushBatch,
        { now, cutoff },
        BATCH_LIMITS,
      );
      const result: FlushResult = batch.ok ? batch.value : await flushOneByOne(ctx, now, cutoff);
      // The transports (A08 PR 3): scheduled after every write above, in bounded batches, so a push
      // or an email only ever follows a row that exists. Each carries its run (N4 (b)), so what it
      // sends is added to this tick's run.
      const batches = await scheduleDelivery(ctx, result.inserted, NOTIFICATIONS_FLUSH_JOB, tickAt);
      const { inserted: _inserted, ...out } = result;
      const counts = flushCounts(result, batches, isTick ? 0 : 1);
      const lines = flushLines(result, {
        batches,
        settled,
        pass: !isTick,
        oneByOne: !batch.ok,
        now,
      });
      const owed = owedFor(batches, now);
      const worked = changedSomething(NOTIFICATIONS_COUNTS[NOTIFICATIONS_FLUSH_JOB], counts);
      const carry = isTick
        ? worked
          ? undefined
          : counts
        : await addPassToRun(
            ctx,
            NOTIFICATIONS_FLUSH_JOB,
            tickAt,
            counts,
            { ...owed, lines },
            args.carried,
          );
      // More behind this batch, or a budget stop: go again now rather than at the next cron minute.
      // An overlap with the cron's own tick is harmless — rows are deleted as they deliver, so two
      // flushes on the same rows conflict, one retries, and it finds them gone.
      if (result.continued) {
        await ctx.scheduler.runAfter(0, internal.notifications.flushNotificationQueue, {
          cutoff,
          ...(tickAt !== undefined ? { tickAt } : {}),
          ...(tickAt !== undefined && carry !== undefined ? { carried: carry } : {}),
        });
      }
      if (!isTick) return out;
      // The day counter (D388): only a tick that is a run counts (N1), so a day's sums
      // are its runs' sums. A call outside the dispatcher has no run, and counts to the day it ran.
      if (worked) await addToNotificationDay(ctx, 'flush', tickAt ?? now, counts);
      return {
        ...out,
        cronReport: cronReportOf(NOTIFICATIONS_COUNTS[NOTIFICATIONS_FLUSH_JOB], counts, {
          ...owed,
          lines,
        }),
      };
    }),
});

/** What one batch of the flush did, and the inbox rows it wrote for the transports. */
interface FlushResult {
  delivered: number;
  dropped: number;
  expired: number;
  failed: number;
  parked: number;
  reads: number;
  continued: boolean;
  inserted: Id<'notifications'>[];
  /** Queue rows taken off the queue: delivered, dropped or expired (a digest's pulled rows too). */
  rows: number;
  /** Written and dropped, by notification type (N2: a type is a kind, never a person). */
  types: Partial<Record<NotificationTypeCountKey, number>>;
}

// ── What the flush and the retry report (D386, D387) ───────────────────────────────────

/** A Notifications job whose runs follow their messages through delivery (`passesTick`). */
export type DeliveringJob = typeof NOTIFICATIONS_FLUSH_JOB | typeof NOTIFICATIONS_RETRY_JOB;

/** Where a delivery batch or a receipt check reports: its tick's run, by the run's own start. */
export interface DeliveryRun {
  job: DeliveringJob;
  tickAt: number;
}

/** `b`'s per-type tallies summed into `a` (both whole counts). */
function addTypes(
  a: Partial<Record<NotificationTypeCountKey, number>>,
  b: Partial<Record<NotificationTypeCountKey, number>>,
): void {
  for (const [key, n] of Object.entries(b) as [NotificationTypeCountKey, number][]) {
    a[key] = (a[key] ?? 0) + n;
  }
}

/**
 * Schedule the transports for `inserted`, in batches of {@link DELIVERY_BATCH}, each carrying its
 * run when the tick was handed one (absent `tickAt`: a call outside the dispatcher, or a pass
 * scheduled before the run followed its messages — nothing to report to). Returns the batch count.
 */
async function scheduleDelivery(
  ctx: MutationCtx,
  inserted: readonly Id<'notifications'>[],
  job: DeliveringJob,
  tickAt: number | undefined,
): Promise<number> {
  let batches = 0;
  for (let i = 0; i < inserted.length; i += DELIVERY_BATCH) {
    await ctx.scheduler.runAfter(0, internal.notificationDelivery.deliverBatch, {
      notificationIds: inserted.slice(i, i + DELIVERY_BATCH),
      ...(tickAt !== undefined ? { run: { job, tickAt } } : {}),
    });
    batches++;
  }
  return batches;
}

/** What a run owes after scheduling `batches` delivery batches (none: nothing). */
function owedFor(batches: number, now: number): { owed?: number; owedUntil?: number } {
  return batches > 0 ? { owed: batches, owedUntil: deliveryOwedUntil(now) } : {};
}

/**
 * **A continuation's counts, added to its tick's run** (exact: the job is `passesTick`), and to the
 * run's day only when they reached it — the guard that keeps a day's sums its runs' sums. A pass with
 * no `tickAt` (scheduled before the deploy) records nothing.
 *
 * **What a quiet tick left behind** (`carried`, as Retention's chains carry theirs, B01-8g-1a): when
 * the tick's run was never written (it changed nothing), the tick's counts and every quiet pass's ride
 * the chain, and the first pass that changes something opens the run with all of them — so a retry
 * whose first fifty rows failed still shows those tries when a later pass delivers. When the tick's
 * run exists (a press by hand always writes one), what was carried is already in it, and only this
 * pass's counts are added. Returns what the next pass carries.
 */
async function addPassToRun(
  ctx: MutationCtx,
  job: DeliveringJob,
  tickAt: number | undefined,
  counts: Record<string, number>,
  add: { owed?: number; owedUntil?: number; lines: CronReportLine[] },
  carried: Readonly<Record<string, number>> | undefined,
): Promise<Record<string, number> | undefined> {
  if (tickAt === undefined) return undefined;
  let own = counts;
  if (carried !== undefined) {
    const run = await ctx.db
      .query('cronRuns')
      .withIndex('by_job_started', (q) => q.eq('job', job).eq('startedAt', tickAt))
      .first();
    if (run === null) {
      own = { ...carried };
      for (const [k, n] of Object.entries(counts)) own[k] = (own[k] ?? 0) + n;
      if (!changedSomething(NOTIFICATIONS_COUNTS[job], own)) return own;
    }
  }
  const reached = await addToTickRun(ctx, job, tickAt, own, { exact: true, ...add });
  if (reached) await addToNotificationDay(ctx, 'pass', tickAt, own);
  return undefined;
}

/**
 * **Stop waiting on runs whose delivery never reported back** (`cronRuns.settleOwedRuns`), and add
 * each one's `unreported` to its tick's day on the settling job's own row (a tick writes its job's
 * row, never delivery's), so the day still sums its runs. Returns how many runs it settled.
 */
export async function settleOwedForDay(
  ctx: MutationCtx,
  job: DeliveringJob,
  now: number,
): Promise<number> {
  const settled = await settleOwedRuns(ctx, job, now);
  const byDay = new Map<number, number>();
  for (const run of settled) {
    const day = notificationDayOf(run.startedAt);
    byDay.set(day, (byDay.get(day) ?? 0) + run.unreported);
  }
  for (const [day, n] of byDay)
    await addToNotificationDay(ctx, dayWriterOf(job), day, { unreported: n });
  return settled.length;
}

/** The day counter's row a job's own tick writes (D388). */
const dayWriterOf = (job: DeliveringJob): 'flush' | 'retry' =>
  job === NOTIFICATIONS_FLUSH_JOB ? 'flush' : 'retry';

/** A count as people read it: `3,000`. */
const fmt = (n: number) => n.toLocaleString('en-US');

/** `key=n` for each per-type tally of `outcome`, in core's type order; empty when none. */
function typeList(
  types: Partial<Record<NotificationTypeCountKey, number>>,
  outcome: 'written' | 'dropped',
): string {
  const prefix = `${outcome}_`;
  return Object.entries(types)
    .filter(([key, n]) => key.startsWith(prefix) && (n ?? 0) > 0)
    .map(([key, n]) => `${key.slice(prefix.length)}=${fmt(n ?? 0)}`)
    .join(' ');
}

/** The batches line: `→ 1 delivery batch`. */
function batchesText(batches: number): string {
  return `→ ${fmt(batches)} delivery ${batches === 1 ? 'batch' : 'batches'}`;
}

/** The flush's counts (core's `NOTIFICATIONS_COUNTS`): zeros kept, per-type keys only when hit. */
function flushCounts(result: FlushResult, batches: number, passes: number): Record<string, number> {
  return {
    rows: result.rows,
    written: result.delivered,
    dropped: result.dropped,
    expired: result.expired,
    failed: result.failed,
    parked: result.parked,
    batches,
    reads: result.reads,
    ...(passes > 0 ? { passes } : {}),
    ...result.types,
  };
}

/**
 * **The flush's lines** (N2): kinds and counts only — never a name, a profile id, a message or a body
 * id. A handful a tick: the head, the inbox writes by type, the re-check's drops by type, the failures,
 * the settle, the continuation.
 */
function flushLines(
  r: FlushResult,
  o: { batches: number; settled: number; pass: boolean; oneByOne: boolean; now: number },
): CronReportLine[] {
  const at = o.now;
  const lines: CronReportLine[] = [];
  const line = (text: string, kind: CronReportLine['kind'] = 'line') =>
    lines.push({ kind, text, loggedAt: at });
  if (o.settled > 0) {
    line(
      `stopped waiting on the delivery of ${fmt(o.settled)} earlier ${o.settled === 1 ? 'run' : 'runs'}`,
      'warn',
    );
  }
  line(
    `${o.pass ? 'pass' : 'flush'} rows=${fmt(r.rows)} written=${fmt(r.delivered)} dropped=${fmt(r.dropped)} expired=${fmt(r.expired)} reads ${fmt(r.reads)} of ${fmt(FLUSH_READ_BUDGET)}`,
  );
  if (o.oneByOne) {
    line(
      `the batch failed, so rows went one at a time: failed=${fmt(r.failed)} parked=${fmt(r.parked)}`,
      'warn',
    );
  }
  const written = typeList(r.types, 'written');
  if (written !== '') line(`inbox wrote ${written} ${batchesText(o.batches)}`);
  const dropped = typeList(r.types, 'dropped');
  if (dropped !== '') line(`recheck dropped ${dropped}`);
  if (r.continued) line('more due: continuing in a new pass');
  return lines;
}

/**
 * A whole batch's limits as one nested transaction. A batch whose real reads pass them — a burst of
 * heavy rows — fails as a batch and is delivered a row at a time, which costs a pass, not a row.
 */
export const BATCH_LIMITS = {
  bytesRead: 8 * MiB,
  documentsRead: 8000,
  // Above the batch's own soft stop (`FLUSH_READ_BUDGET`, reads), so a healthy batch stops itself
  // before it meets this hard limit.
  databaseQueries: 3200,
  documentsWritten: 4000,
};

/** A row's own handling past its re-check: its recipient, block set, delete and inbox insert. */
const FLUSH_ROW_BYTES = 256 * 1024;

/** The most the batch's own read of the queue takes by weight (`maximumBytesRead`). */
const BATCH_PAGE_BYTES = 2 * MiB;

/** One row delivered alone: its row, recipient, block set, digest pull or trigger re-read. */
const ROW_ITEM: ItemBudget = {
  limits: { bytesRead: 3 * MiB, documentsRead: 2000, databaseQueries: 200, documentsWritten: 500 },
  reserve: { bytesRead: 1 * MiB, documentsRead: 200, databaseQueries: 100, documentsWritten: 100 },
};

/**
 * One batch of the flush, or one row (`only`), as a nested transaction: the delivery itself, as it
 * always was. Only its class leaves it on a failure (`asItem`).
 */
export const flushBatch = internalMutation({
  args: {
    now: v.number(),
    cutoff: v.number(),
    /** Deliver this row alone — the one-by-one path, and the retry of a parked row. */
    only: v.optional(v.id('notificationQueue')),
  },
  handler: (ctx, args): Promise<FlushResult> =>
    asItem(args.only ?? 'batch', () => flushRows(ctx, args)),
});

/** What a report's comments' authors are owed, told now that it is back (`lib/notificationQueue`). */
export const tellOwedComments = internalMutation({
  args: { reportId: v.id('reports') },
  handler: async (ctx, { reportId }): Promise<void> => {
    if (await tellOwed(ctx, reportId, Date.now())) {
      await ctx.scheduler.runAfter(0, internal.notifications.tellOwedComments, { reportId });
    }
  },
});

/**
 * The batch failed: deliver each due row alone, in its own nested transaction, and record the ones
 * that fail on their rows (`lib/attempts`) — moved just past this run's cutoff, parked at the third
 * failure in a row. A pass stops at the batch cap or when it can't afford another row at its whole
 * limits, and continues.
 */
async function flushOneByOne(ctx: MutationCtx, now: number, cutoff: number): Promise<FlushResult> {
  const out: FlushResult = {
    delivered: 0,
    dropped: 0,
    expired: 0,
    failed: 0,
    parked: 0,
    reads: 0,
    continued: false,
    inserted: [],
    rows: 0,
    types: {},
  };
  for (let n = 0; ; n++) {
    if (n >= FLUSH_BATCH_CAP || !(await affords(ctx, ROW_ITEM))) {
      out.continued = true;
      break;
    }
    const row = await ctx.db
      .query('notificationQueue')
      .withIndex('by_parked_flush', (q) => q.eq('parkedAt', undefined).lte('flushAfter', cutoff))
      .first();
    if (!row) break;
    const one = await runIsolated<FlushResult>(
      ctx,
      internal.notifications.flushBatch,
      { now, cutoff, only: row._id },
      ROW_ITEM.limits,
    );
    if (one.ok) {
      out.delivered += one.value.delivered;
      out.dropped += one.value.dropped;
      out.expired += one.value.expired;
      out.reads += one.value.reads;
      out.rows += one.value.rows;
      addTypes(out.types, one.value.types);
      out.inserted.push(...one.value.inserted);
      continue;
    }
    out.failed++;
    if ((await recordQueueFailure(ctx, row, one.errorClass, now, { cutoff })) === 'parked') {
      out.parked++;
      console.error(`notifications.flush: parked queue row ${row._id} after repeated failures`);
    }
  }
  return out;
}

/**
 * Record a failed delivery on the row, by the rule (`lib/attempts`): one more in a row and its class;
 * parked at the third. The walk moves it just past its run's cutoff, so the run tries it once; the
 * retry leaves it parked, re-stamped as just tried. Its first due time is kept for the freshness rule.
 */
export async function recordQueueFailure(
  ctx: MutationCtx,
  row: Doc<'notificationQueue'>,
  errorClass: string,
  now: number,
  opts: { cutoff?: number; byDailyRetry?: boolean },
): Promise<'failed' | 'parked'> {
  const { next, parked } = failedAttempt(
    {
      attempts: row.attempts,
      errorClass: row.lastErrorClass,
      parkedAt: row.parkedAt,
      retriedAt: row.retriedAt,
    },
    errorClass,
    now,
    opts.byDailyRetry,
  );
  await ctx.db.patch(row._id, {
    attempts: next.attempts,
    lastErrorClass: next.errorClass,
    parkedAt: next.parkedAt,
    retriedAt: next.retriedAt,
    firstDueAt: dueClockOf(row),
    ...(opts.cutoff !== undefined ? { flushAfter: Math.max(row.flushAfter, opts.cutoff + 1) } : {}),
  });
  await mirrorFailure(ctx, 'notifications', row._id, next, now);
  return parked ? 'parked' : 'failed';
}

/** Mirrored failures a retry run checks for work that went some other way, at most. */
const MIRRORS_CHECKED = 10;

/** Parked rows the hourly retry tries a pass, at most. */
const RETRY_PER_PASS = 50;

/**
 * **Parked notifications, retried hourly** (D258) — hourly rather than daily, because a notification
 * is only worth sending inside its freshness window (`NOTIFICATION_FRESH_MS`): a row parked by a bad
 * deploy fixed within the morning still lands, and one past its window is expired here instead.
 * Least recently tried first, each in its own nested transaction, once a run (only what was parked or
 * last tried before the run began). Delivered, dropped or expired: gone. Failed again: still parked,
 * re-stamped and noted as retried.
 */
export const retryParkedNotifications = internalMutation({
  args: {
    cutoff: v.optional(v.number()),
    /** The run's start (B01-8g-2, N4 (b)): as the flush's `tickAt`. */
    tickAt: v.optional(v.number()),
    /** A quiet tick's and quiet passes' counts, as the flush's `carried`. */
    carried: carriedArg,
  },
  handler: (
    ctx,
    args,
  ): Promise<{
    delivered: number;
    dropped: number;
    expired: number;
    failed: number;
    more: boolean;
    cronReport?: CronReport;
  }> =>
    traced('notifications.retryParkedNotifications', args, async () => {
      const now = Date.now();
      const isTick = args.cutoff === undefined;
      const cutoff = args.cutoff ?? now;
      const { tickAt } = args;
      const settled = isTick ? await settleOwedForDay(ctx, NOTIFICATIONS_RETRY_JOB, now) : 0;
      const counts = { delivered: 0, dropped: 0, expired: 0, failed: 0 };
      const types: Partial<Record<NotificationTypeCountKey, number>> = {};
      const inserted: Id<'notifications'>[] = [];
      let tried = 0;
      let more = false;
      for (let n = 0; ; n++) {
        if (n >= RETRY_PER_PASS || !(await affords(ctx, ROW_ITEM))) {
          more = true;
          break;
        }
        const row = await ctx.db
          .query('notificationQueue')
          .withIndex('by_parked_flush', (q) => q.gt('parkedAt', 0).lt('parkedAt', cutoff))
          .first();
        if (!row) break;
        tried++;
        const one = await runIsolated<FlushResult>(
          ctx,
          internal.notifications.flushBatch,
          { now, cutoff: now, only: row._id },
          ROW_ITEM.limits,
        );
        if (one.ok) {
          counts.delivered += one.value.delivered;
          counts.dropped += one.value.dropped;
          counts.expired += one.value.expired;
          addTypes(types, one.value.types);
          inserted.push(...one.value.inserted);
          continue;
        }
        counts.failed++;
        await recordQueueFailure(ctx, row, one.errorClass, now, { byDailyRetry: true });
      }
      const batches = await scheduleDelivery(ctx, inserted, NOTIFICATIONS_RETRY_JOB, tickAt);
      // Mirrored failures of rows that went some other way (erased with an account, the season purge).
      let forgotten = 0;
      if (!more) {
        forgotten = await forgetGoneMirrors(ctx, 'notifications', MIRRORS_CHECKED, async (key) => {
          const id = ctx.db.normalizeId('notificationQueue', key);
          const row = id ? await ctx.db.get(id) : null;
          return row?.attempts !== undefined;
        });
      }
      const out = { ...counts, more };
      const report: Record<string, number> = {
        tried,
        written: counts.delivered,
        dropped: counts.dropped,
        expired: counts.expired,
        failed: counts.failed,
        batches,
        forgotten,
        ...(isTick ? {} : { passes: 1 }),
        ...types,
      };
      const lines = retryLines({ ...counts, tried, forgotten, types, more }, batches, settled, now);
      const owed = owedFor(batches, now);
      const worked = changedSomething(NOTIFICATIONS_COUNTS[NOTIFICATIONS_RETRY_JOB], report);
      const carry = isTick
        ? worked
          ? undefined
          : report
        : await addPassToRun(
            ctx,
            NOTIFICATIONS_RETRY_JOB,
            tickAt,
            report,
            { ...owed, lines },
            args.carried,
          );
      if (more) {
        await ctx.scheduler.runAfter(0, internal.notifications.retryParkedNotifications, {
          cutoff,
          ...(tickAt !== undefined ? { tickAt } : {}),
          ...(tickAt !== undefined && carry !== undefined ? { carried: carry } : {}),
        });
      }
      if (!isTick) return out;
      // The day counter (D388), as the flush's: a tick that is a run counts.
      if (worked) await addToNotificationDay(ctx, 'retry', tickAt ?? now, report);
      return {
        ...out,
        cronReport: cronReportOf(NOTIFICATIONS_COUNTS[NOTIFICATIONS_RETRY_JOB], report, {
          ...owed,
          lines,
        }),
      };
    }),
});

/** The retry's lines (N2): kinds and counts only. */
function retryLines(
  r: {
    delivered: number;
    dropped: number;
    expired: number;
    failed: number;
    tried: number;
    forgotten: number;
    types: Partial<Record<NotificationTypeCountKey, number>>;
    more: boolean;
  },
  batches: number,
  settled: number,
  now: number,
): CronReportLine[] {
  const lines: CronReportLine[] = [];
  const line = (text: string, kind: CronReportLine['kind'] = 'line') =>
    lines.push({ kind, text, loggedAt: now });
  if (settled > 0) {
    line(
      `stopped waiting on the delivery of ${fmt(settled)} earlier ${settled === 1 ? 'run' : 'runs'}`,
      'warn',
    );
  }
  line(
    `retry tried=${fmt(r.tried)} written=${fmt(r.delivered)} dropped=${fmt(r.dropped)} expired=${fmt(r.expired)} failed=${fmt(r.failed)}`,
    r.failed > 0 ? 'warn' : 'line',
  );
  const written = typeList(r.types, 'written');
  if (written !== '') line(`inbox wrote ${written} ${batchesText(batches)}`);
  const dropped = typeList(r.types, 'dropped');
  if (dropped !== '') line(`recheck dropped ${dropped}`);
  if (r.forgotten > 0) line(`forgot ${fmt(r.forgotten)} failures of rows that went some other way`);
  if (r.more) line('more parked: continuing in a new pass');
  return lines;
}

/** What a report says now, as far as a notice cares; `null` for one that is gone. */
type NoticeReport = {
  /** Thin throughout: what the alerts turn on. */
  thin: boolean;
  /** Carries the warning at all, a single thin spot included: what is marked. */
  warned: boolean;
  dontGo: boolean;
  visible: boolean;
  createdAt: number;
  /**
   * Someone went through (D503), and where its own alert stands: `waiting` to be decided, `sent`, or
   * `none` because another report's covers the accident or it is old news. Absent without the section.
   */
  accident?: 'waiting' | 'sent' | 'none';
} | null;

/** What a favorite, great, thin or accident row says once its reports are read back. */
interface SettledNotice {
  type: NotificationType;
  reportId?: Id<'reports'>;
  count: number;
  /** Its other reports with the warning, newest first: what the bell's mark reads after `reportId`. */
  thinReportIds?: Id<'reports'>[];
  /** In the bell only: every report in it is thin throughout, and this person hasn't asked for those. */
  quiet?: true;
}

/**
 * **What a report notice says, and whether it rings** (D502), from its reports as they stand at the
 * flush and the person's switches now. `null` drops the row. *Thin* is thin throughout; a report with a
 * thin spot on thicker ice is delivered as ever and only marked.
 *
 * | row | delivered as |
 * |---|---|
 * | favorite, some report not thin | *New report*, with a push as ever |
 * | favorite, all thin, thin ice asked for | *Thin ice reported*, with a push |
 * | favorite, all thin, not asked for | *New report*, marked, no push — unless one says *Don't go* |
 * | favorite switch off, thin ice asked for | its thin reports only, as *Thin ice reported* |
 * | great | its reports that aren't thin, or nothing |
 * | thin (nearby) | its visible thin reports, or nothing |
 *
 * So an edit before the notice goes is followed: a report made thin can no longer ring as great ice or
 * as a favorite's news, and one corrected upward is ordinary news to a favorite and none to the rest. An
 * edit never tells anyone new, as before.
 *
 * A report deleted or hidden in the window has no say beside one that stands: posting 5″, deleting it
 * and posting 1.5″ is a thin report. With none standing, the notice goes as it always did, and never as
 * thin ice.
 *
 * **Someone went through** (D503): `accident_report` goes while its report is up with the section on it. A
 * person who gets those isn't told of the same report again here, so it is left out of their row; and it is
 * left out of *great* for everyone, always.
 *
 * A report that couldn't be read back (`readNotice`) counts as one that isn't thin: a favorite's push is
 * held only when every report in the notice is known to be thin and none says *Don't go*.
 */
function settleReportNotice(
  row: Doc<'notificationQueue'>,
  profile: Doc<'profiles'>,
  /** The reports read back, by id: every one of the row's, or the newest that fit (`readNotice`). */
  read: ReadonlyMap<Id<'reports'>, NoticeReport>,
): SettledNotice | null {
  const wants = recipientWants(profile, row.type);
  const asWritten: SettledNotice = {
    type: row.type,
    count: row.count,
    ...(row.latestReportId !== undefined ? { reportId: row.latestReportId } : {}),
  };
  if (row.kind === 'accident') {
    // The one it links, which is always read first.
    const report = row.latestReportId === undefined ? null : read.get(row.latestReportId);
    return wants && report?.visible && report.accident !== undefined ? asWritten : null;
  }
  if (row.kind !== 'favorite' && row.kind !== 'great' && row.kind !== 'thin') {
    return wants ? asWritten : null;
  }

  // Newest first, by the report's own time.
  const reports: { id: Id<'reports'>; now: NoticeReport }[] = [];
  const toldOfAccidents = recipientWants(profile, 'accident_report');
  let seen = 0;
  for (const id of noticeReportIds(row)) {
    const now = read.get(id);
    if (now === undefined) continue; // it didn't fit: still counted
    seen++;
    // Told by its own alert, or taken down before that went, which stops both.
    const told = now?.accident !== undefined && (now.accident === 'sent' || !now.visible);
    if (toldOfAccidents && told && row.kind !== 'great') continue;
    reports.push({ id, now });
  }
  reports.sort((a, b) => (b.now?.createdAt ?? 0) - (a.now?.createdAt ?? 0));
  const leftOut = seen - reports.length;
  if (leftOut > 0) {
    if (reports[0] === undefined) return null;
    asWritten.count -= leftOut;
    asWritten.reportId = reports[0].id;
  }
  const standing = reports.filter((r) => r.now?.visible);
  const judged = standing.length > 0 ? standing : reports;
  const thin = judged.filter((r) => r.now?.thin);

  /** The mark's reports, among those the notice counts. */
  const markFrom = (kept: typeof reports, reportId?: Id<'reports'>) => {
    const warned = markIds(kept.filter((r) => r.now?.warned && r.id !== reportId).map((r) => r.id));
    return warned.length > 0 ? { thinReportIds: warned } : {};
  };

  if (row.kind === 'great') {
    if (!wants) return null;
    const kept = judged.filter((r) => !r.now?.thin && r.now?.accident === undefined);
    if (kept.length === judged.length)
      return { ...asWritten, ...markFrom(judged, row.latestReportId) };
    return kept[0] === undefined
      ? null
      : {
          type: row.type,
          reportId: kept[0].id,
          count: row.count - (reports.length - kept.length),
          ...markFrom(kept, kept[0].id),
        };
  }

  const wantsThin = recipientWants(profile, 'thin_ice_report');
  const newestThin = standing.length > 0 ? thin[0] : undefined;
  if (row.kind === 'thin') {
    return wantsThin && newestThin !== undefined
      ? { type: 'thin_ice_report', reportId: newestThin.id, count: thin.length }
      : null;
  }

  const allRead = noticeReportIds(row).every((id) => read.has(id));
  const allThin = allRead && thin.length > 0 && thin.length === judged.length;
  const asThinIce = wantsThin && allThin && newestThin !== undefined;
  if (recipientWants(profile, 'favorite_report') && !asThinIce) {
    const quiet = allThin && !thin.some((r) => r.now?.dontGo);
    return {
      ...asWritten,
      type: 'favorite_report',
      ...markFrom(judged, asWritten.reportId),
      ...(quiet ? { quiet } : {}),
    };
  }
  return wantsThin && newestThin !== undefined
    ? {
        type: 'thin_ice_report',
        reportId: newestThin.id,
        count: thin.length === reports.length ? asWritten.count : thin.length,
      }
    : null;
}

/**
 * The delivery: a batch of due rows, or one row. See `flushNotificationQueue`'s notes for the
 * batching, the digest pull and the budget guard — all unchanged by D258, which only wraps this.
 */
async function flushRows(
  ctx: MutationCtx,
  { now, cutoff, only }: { now: number; cutoff: number; only?: Id<'notificationQueue'> },
): Promise<FlushResult> {
  // Whether more is behind the batch decides whether to continue — the page's `isDone` settles it.
  // Parked rows are out of the range (D258); `only` is one row, the one-by-one path's or the retry's.
  const onlyRow = only !== undefined ? await ctx.db.get(only) : null;
  // The batch's read is bounded by weight as well as rows (D258): a queue row's coalesced actors are
  // uncapped, so a page of heavy rows ends early — and continues — rather than reading past the
  // batch's limits and failing it into the one-by-one path every pass.
  const head =
    only !== undefined
      ? null
      : await ctx.db
          .query('notificationQueue')
          .withIndex('by_parked_flush', (q) =>
            q.eq('parkedAt', undefined).lte('flushAfter', cutoff),
          )
          .paginate({
            cursor: null,
            numItems: FLUSH_BATCH_CAP,
            maximumBytesRead: BATCH_PAGE_BYTES,
          });
  const due = head ? head.page : onlyRow ? [onlyRow] : [];
  const batchFull = head ? !head.isDone : false;

  let delivered = 0;
  let dropped = 0;
  let expired = 0;
  // Rows taken off the queue, and written and dropped by type (D386: kinds, never people).
  let taken = 0;
  const types: Partial<Record<NotificationTypeCountKey, number>> = {};
  const tally = (outcome: 'written' | 'dropped', type: NotificationType) => {
    const key = notificationTypeCountKey(outcome, type);
    types[key] = (types[key] ?? 0) + 1;
  };
  // The read tally. Each helper below adds what it costs — an estimate, deliberately on the high
  // side, so the budget is a floor on headroom rather than a ceiling on accuracy. The probe read
  // one row past the cap when the batch is full.
  let reads = due.length + (batchFull ? 1 : 0);
  // Users whose digest this batch has already delivered (their later rows in `due` are gone).
  const digested = new Set<Id<'profiles'>>();
  // Set when the budget stopped the batch before it finished `due`.
  let stoppedEarly = false;

  // **Eligibility is re-checked at delivery, not only at enqueue** (PR #30 review). Rows survive in
  // this table across a debounce window or until 8pm, so the state they were queued against is not
  // the state they are delivered into: a person can request deletion — or be suspended or banned —
  // in between, and the row would land anyway. Gating only where notifications are *generated* would
  // have left exactly the backlog a departing user can no longer mute.
  //
  // Memoized per tick because a batch is many rows over few users (that's what coalescing is for), so
  // this costs a handful of reads rather than one per row. An ineligible row is deleted rather than
  // left: it will never become deliverable again by sitting here, and a ghost's rows are erased by
  // finalization regardless.
  const eligibility = new Map<Id<'profiles'>, Doc<'profiles'> | null>();
  async function deliverable(userId: Id<'profiles'>): Promise<Doc<'profiles'> | null> {
    const memo = eligibility.get(userId);
    if (memo !== undefined) return memo;
    const profile = await ctx.db.get(userId);
    reads += 1;
    const ok = profile !== null && canReceiveNotifications(profile) ? profile : null;
    eligibility.set(userId, ok);
    return ok;
  }
  // The recipient's block set, for the actor rows' re-check — loaded once per recipient per tick
  // for the same reason eligibility is memoized.
  const blockSets = new Map<Id<'profiles'>, ReadonlySet<string>>();
  async function blockedFor(userId: Id<'profiles'>): Promise<ReadonlySet<string>> {
    const memo = blockSets.get(userId);
    if (memo) return memo;
    const set = await loadBlockedAuthorIds(ctx, userId);
    // Two index scans, one row per block *edge* — a mutual block is two rows and one set entry,
    // so the +2 is the pad for that as much as for the scans themselves.
    reads += 2 + set.size;
    blockSets.set(userId, set);
    return set;
  }
  // The reports the report notices name, read once a batch: a burst is many people's rows about one.
  const noticeReports = new Map<Id<'reports'>, NoticeReport>();
  const clock = now;
  async function noticeReport(id: Id<'reports'>): Promise<NoticeReport> {
    const memo = noticeReports.get(id);
    if (memo !== undefined) return memo;
    const report = await ctx.db.get(id);
    reads += 1;
    const now: NoticeReport = report && {
      thin: isThin(report),
      warned: thinIceOf(report.iceThickness) !== null,
      dontGo: report.suitability === 'dont_go',
      visible: report.moderationStatus === 'visible',
      createdAt: report.createdAt,
      ...(report.accident !== undefined ? { accident: accidentAlertState(report, clock) } : {}),
    };
    noticeReports.set(id, now);
    return now;
  }
  /**
   * Read back a notice's reports, newest first, while the transaction's live bytes hold another at its
   * worst. `false` when some didn't fit: a batch then ends before this row, which leads the next with a
   * whole budget. That holds a full notice of reports at every one of core's caps; one that leads and
   * still doesn't fit is settled on what was read, so it can never be held up for good.
   */
  async function readNotice(row: Doc<'notificationQueue'>): Promise<boolean> {
    // The one it links leads: an accident's row is settled on that report alone (D503).
    const ids = new Set([
      ...(row.latestReportId !== undefined ? [row.latestReportId] : []),
      ...[...noticeReportIds(row)].reverse(),
    ]);
    let n = 0;
    for (const id of ids) {
      const first = n++ === 0;
      if (noticeReports.has(id)) continue;
      if (!first) {
        const left = (await ctx.meta.getTransactionMetrics()).bytesRead.remaining;
        if (left < DOC_MAX + FLUSH_ROW_BYTES) return false;
      }
      await noticeReport(id);
    }
    return true;
  }
  // A delete fetches the row it removes, so it is charged like a read. Every row the batch
  // processes ends in one (delivered or dropped), as does every digest row the pull reaches — left
  // uncharged, a full batch would sit ~250 + one digest's worth under the tally it reports.
  async function remove(row: Doc<'notificationQueue'>): Promise<void> {
    await ctx.db.delete(row._id);
    reads += 1;
    taken += 1;
    // A row that had failed takes its mirrored state with it (D258).
    if (row.attempts !== undefined) await clearFailure(ctx, 'notifications', row._id);
  }

  // Every row this tick inserts, handed to the transports in bounded batches once the writes are
  // committed (A08 PR 3). The inbox row is the product; the push and the email are what follow it.
  const inserted: Id<'notifications'>[] = [];

  /**
   * Every due digest row this user has — the whole of their digest, wherever the rows sit in the
   * `by_flush` order (see the doc above). `by_user` also returns their pending favorite/great/actor
   * rows; it's per-user-small either way, and they're filtered here rather than through a wider
   * index nothing else would use.
   */
  async function dueDigestRowsFor(userId: Id<'profiles'>): Promise<Doc<'notificationQueue'>[]> {
    const rows = await ctx.db
      .query('notificationQueue')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect();
    reads += rows.length;
    // A parked row is the retry's, never pulled into a fresh digest (D258) — unless it is the row
    // being retried; and a row past its window is expired, not sent.
    const due = rows.filter(
      (r) =>
        r.kind === 'digest' &&
        r.flushAfter <= cutoff &&
        (r.parkedAt === undefined || r._id === only),
    );
    const fresh: Doc<'notificationQueue'>[] = [];
    for (const r of due) {
      if (isStaleQueueRow(r, now)) {
        await remove(r);
        expired++;
      } else fresh.push(r);
    }
    return fresh;
  }

  for (const [i, row] of due.entries()) {
    // Delivered (and deleted) earlier this batch by its user's digest pull. Skipped ahead of the
    // budget guard: it costs nothing, and letting it trip the guard would schedule a continuation
    // for rows that are already gone.
    if (row.kind === 'digest' && digested.has(row.userId)) continue;
    // Checked before the row is touched, so a row is delivered whole or not at all; the first row
    // is exempt (the progress guarantee, see the doc above).
    if (i > 0 && reads >= FLUSH_READ_BUDGET) {
      stoppedEarly = true;
      break;
    }
    // And by bytes (B01-5c): an actor row's re-check is started only while the batch's live bytes
    // left hold its worst case (`settleByteCost`) and the row's own handling. A batch of heavy
    // re-checks — a declined admit's asks, each near the document limit — then ends here and goes on
    // in its continuation, rather than reading past the batch's limit, rolling back whole, and
    // falling to one row at a time.
    // A report notice reads its reports back (D502), nearly always one another row has already read; past
    // the first, `readNotice` asks for each.
    if (i > 0 && row.kind !== 'digest') {
      const left = (await ctx.meta.getTransactionMetrics()).bytesRead.remaining;
      const cost = row.trigger !== undefined ? settleByteCost(row.trigger) : DOC_MAX;
      if (left < cost + FLUSH_ROW_BYTES) {
        stoppedEarly = true;
        break;
      }
    }
    // Past its window: expired, never delivered late as if fresh (D258).
    if (isStaleQueueRow(row, now)) {
      await remove(row);
      expired++;
      continue;
    }
    const profile = await deliverable(row.userId);
    // The type's own toggle is re-read too: a person who switched "comments on my reports" off
    // during the settle window meant it to apply to the comment that was already queued. A report
    // notice asks its own switches below, since which one it needs depends on what its reports say now.
    const isReportNotice = row.kind !== 'digest' && row.trigger === undefined;
    if (!profile || (!isReportNotice && !recipientWants(profile, row.type))) {
      await remove(row);
      dropped++;
      tally('dropped', row.type);
      continue;
    }
    if (row.kind === 'digest') {
      const rows = await dueDigestRowsFor(row.userId);
      // One consolidated digest per user: enumerate the bodies (each with its own coalesced
      // count), carry the grand `totalCount`, and key the collapse-id per user so a later push
      // replaces cleanly. A body is listed once however many rows carry it (D258 lets one key hold
      // several: a row from before the rule, a parked one being retried, a zone change, a late
      // flush) — its counts summed, its report the newest row's.
      const byBody = new Map<
        Id<'waterBodies'>,
        {
          waterBodyId: Id<'waterBodies'>;
          reportId: Id<'reports'>;
          count: number;
          at: number;
          thinReportIds?: Id<'reports'>[];
          accidentReportIds?: Id<'reports'>[];
        }
      >();
      for (const r of rows) {
        if (r.waterBodyId === undefined || r.latestReportId === undefined) continue;
        // The newest report by its own time (`latestAt`), never by the row's creation time, which a
        // later event joining the row does not move (D258, Greptile #116). A row from before D258
        // has only its `createdAt`, and is never joined since, so it drains within the day.
        const at = r.latestAt ?? r.createdAt;
        const seen = byBody.get(r.waterBodyId);
        if (!seen) {
          byBody.set(r.waterBodyId, {
            waterBodyId: r.waterBodyId,
            reportId: r.latestReportId,
            count: r.count,
            at,
            ...(r.thinReportIds !== undefined ? { thinReportIds: r.thinReportIds } : {}),
            ...(r.accidentReportIds !== undefined
              ? { accidentReportIds: r.accidentReportIds }
              : {}),
          });
          continue;
        }
        seen.count += r.count;
        if (r.thinReportIds !== undefined) {
          seen.thinReportIds =
            at >= seen.at
              ? markIds(r.thinReportIds, seen.thinReportIds)
              : markIds(seen.thinReportIds, r.thinReportIds);
        }
        if (r.accidentReportIds !== undefined) {
          seen.accidentReportIds =
            at >= seen.at
              ? markIds(r.accidentReportIds, seen.accidentReportIds)
              : markIds(seen.accidentReportIds, r.accidentReportIds);
        }
        if (at >= seen.at) {
          seen.reportId = r.latestReportId;
          seen.at = at;
        }
      }
      const bodies = [...byBody.values()].map(({ at: _at, ...b }) => b);
      const totalCount = bodies.reduce((sum, b) => sum + b.count, 0);
      inserted.push(
        await ctx.db.insert('notifications', {
          userId: row.userId,
          type: 'nearby_report_digest',
          payload: { bodies, totalCount, coalesceKey: `${row.userId}:digest` },
          createdAt: now,
        }),
      );
      for (const r of rows) await remove(r);
      digested.add(row.userId);
      delivered++;
      tally('written', 'nearby_report_digest');
      continue;
    }
    if (row.trigger !== undefined) {
      // An actor row (D169): re-read the trigger and deliver only what's still true. A dropped row
      // is deleted, not retried — the thing that would make it true again is a *new* action, which
      // enqueues its own row.
      const payload = await settleTrigger(ctx, row.trigger, await blockedFor(row.userId), now);
      reads += settleReadCost(row.trigger);
      await remove(row);
      if (!payload) {
        dropped++;
        tally('dropped', row.type);
        continue;
      }
      inserted.push(
        await ctx.db.insert('notifications', {
          userId: row.userId,
          type: row.type,
          payload: { ...payload, coalesceKey: row.coalesceKey },
          createdAt: now,
        }),
      );
      // A watch skate's evening reminder, written: the invitation's bell rows go now, not when it
      // was queued, so a reminder dropped above never leaves the skate with none (B09 §5.1).
      if (row.trigger.kind === 'activity' && row.trigger.reminder === true) {
        await dropInvitationBellRows(ctx, row.userId, row.trigger.activityId);
      }
      delivered++;
      tally('written', row.type);
      continue;
    }
    if (!(await readNotice(row)) && i > 0) {
      stoppedEarly = true;
      break;
    }
    // Its report of an accident is still inside its five minutes (D503): this row waits to hear whether
    // that alert goes, so nobody hears of one report twice. A parked row is tried once and never waits.
    if (
      (row.kind === 'favorite' || row.kind === 'thin') &&
      row.parkedAt === undefined &&
      recipientWants(profile, 'accident_report')
    ) {
      const reports = noticeReportIds(row).map((id) => noticeReports.get(id));
      if (reports.some((r) => r?.visible && r.accident === 'waiting')) {
        await ctx.db.patch(row._id, { flushAfter: Math.max(now, cutoff) + ACCIDENT_HOLD_MS });
        reads += 1;
        continue;
      }
    }
    const notice = settleReportNotice(row, profile, noticeReports);
    await remove(row);
    if (!notice) {
      dropped++;
      tally('dropped', row.type);
      continue;
    }
    const { type, ...says } = notice;
    inserted.push(
      await ctx.db.insert('notifications', {
        userId: row.userId,
        type,
        payload: { waterBodyId: row.waterBodyId, ...says, coalesceKey: row.coalesceKey },
        createdAt: now,
      }),
    );
    delivered++;
    tally('written', type);
  }

  const continued = batchFull || stoppedEarly;
  return {
    delivered,
    dropped,
    expired,
    failed: 0,
    parked: 0,
    reads,
    continued,
    inserted,
    rows: taken,
    types,
  };
}

// ── The inbox read path (A08 / §1.1) ────────────────────────────────────────────────────────────────

/**
 * The signed-in user's notifications, newest first, **paginated** — a season of notification history
 * is unbounded, and `.collect()` on a per-user table is the pattern A01 spent a phase removing. Each
 * page is resolved into renderable views (`lib/notificationResolve.ts`); rows whose actors are all
 * blocked are omitted, so a page can come back slightly short.
 */
export const list = query({
  args: {
    paginationOpts: paginationOptsValidator,
    /**
     * The notification types this client words (B01-5). Absent — every build installed before the
     * Inbox wave — reads as the types every build knows; a type outside it is served as the `unknown`
     * row, which every build words, so an older phone never meets a case its core lacks.
     */
    knows: v.optional(v.array(v.string())),
  },
  handler: async (ctx, { paginationOpts, knows }) => {
    // Fail soft like `unreadCount`: the route is behind the auth gate, but a hard refresh can run
    // the subscription a frame before the Convex client has its token, and an empty page beats an
    // error boundary for that frame.
    const profile = await getCurrentProfile(ctx);
    if (!profile) return { page: [], isDone: true, continueCursor: '' };
    const now = Date.now();
    const page = await ctx.db
      .query('notifications')
      .withIndex('by_user', (q) => q.eq('userId', profile._id))
      .order('desc')
      .paginate(paginationOpts);
    const blocked = await loadBlockedAuthorIds(ctx, profile._id);
    const known = new Set<string>(knows ?? NOTIFICATION_TYPES_EVERY_BUILD_KNOWS);
    const views = await resolveNotifications(ctx, page.page, blocked, now);
    return {
      ...page,
      page: views.map((view) =>
        view.type === 'unknown' || known.has(view.type)
          ? view
          : {
              id: view.id,
              createdAt: view.createdAt,
              ...(view.readAt !== undefined ? { readAt: view.readAt } : {}),
              type: 'unknown' as const,
            },
      ),
    };
  },
});

/**
 * The badge stops counting here — `unreadCount` never returns more than this. The mobile You tab
 * shows its dot on every screen, so `unreadCount` is effectively an app-wide subscription and has to
 * stay one bounded indexed read: a badge that says "99" for an inbox of ten thousand is right, and
 * a query that scans ten thousand rows to say "10,000" is not.
 */
export const UNREAD_COUNT_CAP = 99;

/**
 * Unread notifications for the badge, capped at `UNREAD_COUNT_CAP` — an indexed equality on
 * `(userId, readAt = undefined)`. Answers 0 rather than throwing when there's no profile yet: both
 * clients subscribe from their shell, which can render a frame before the profile row exists after
 * sign-up.
 */
export const unreadCount = query({
  args: {},
  handler: async (ctx): Promise<number> => {
    const profile = await getCurrentProfile(ctx);
    if (!profile) return 0;
    const unread = await ctx.db
      .query('notifications')
      .withIndex('by_user_read', (q) => q.eq('userId', profile._id).eq('readAt', undefined))
      .take(UNREAD_COUNT_CAP);
    return unread.length;
  },
});

/** Unread rows stamped per `markRead` call — the same posture as the flush cap. */
const MARK_READ_BATCH_CAP = 500;

/**
 * Stamp `readAt` on one notification, or on every unread one created at or before `before` — the
 * "mark all read" the list calls once, when it opens. `before` defaults to **the server's now**, and
 * the default is the one the clients use: `list` omits rows whose actors are all blocked but
 * `unreadCount` counts them, so a bound taken from the newest row the list *showed* would leave a
 * blocked actor's row unread forever and the badge lit for something nobody can see. Stamping
 * everything that exists at open keeps the badge and the list agreeing; a notification that lands
 * after the open is newer than the bound and stays unread until the next visit. Owner-only; a
 * foreign or vanished id is a no-op rather than an error, because the client sends ids it was shown
 * and a row can be purged in between.
 *
 * **Returns the ids it stamped.** The list is reactive, so the moment this lands every row it just
 * showed re-renders with `readAt` set — and the "new since your last visit" dot would vanish before
 * anyone saw it. The client keeps this set for the life of the visit and draws the dot from it, which
 * is the inbox convention (new until you leave, not new until the server hears you arrived).
 */
export const markRead = mutation({
  args: { notificationId: v.optional(v.id('notifications')), before: v.optional(v.number()) },
  handler: async (ctx, { notificationId, before }): Promise<Id<'notifications'>[]> => {
    const profile = await requireProfile(ctx);
    const now = Date.now();
    if (notificationId !== undefined) {
      const row = await ctx.db.get(notificationId);
      if (row && row.userId === profile._id && row.readAt === undefined) {
        await ctx.db.patch(notificationId, { readAt: now });
        return [notificationId];
      }
      return [];
    }
    const bound = before ?? now;
    // Bounded like the flush, and **newest first**: the caller is a list that just showed its top
    // rows, so those are the ones that must be stamped. A pathological backlog older than the cap
    // stays unread — it's the part nobody has scrolled to.
    const unread = await takeCapped(
      ctx.db
        .query('notifications')
        .withIndex('by_user_read', (q) => q.eq('userId', profile._id).eq('readAt', undefined))
        .order('desc'),
      MARK_READ_BATCH_CAP,
      'notifications.markRead',
    );
    const stamped: Id<'notifications'>[] = [];
    for (const row of unread) {
      if (row.createdAt > bound) continue;
      await ctx.db.patch(row._id, { readAt: now });
      stamped.push(row._id);
    }
    return stamped;
  },
});
