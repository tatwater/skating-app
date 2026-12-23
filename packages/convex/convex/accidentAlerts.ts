/**
 * **The alert that someone went through the ice** (D503, `accident_report`): once per accident, to
 * whoever favorited the lake or its bay and to whoever could drive there. `decide` runs five minutes after
 * the section first appears, `fanOut` walks people a page at a time, and the queue's flush
 * (`notifications.ts`) asks once more whether the report still stands and the person still wants it.
 */

import {
  accidentIsNews,
  bandForCoord,
  bandWithinRadius,
  type DriveTimeBand,
  isActive,
  isDriveTimeBand,
  isSameAccident,
  standingOf,
  viewerDriveTime,
} from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { accidentHappenedAt } from './lib/accidentNotices';
import { lakeClock } from './lib/lakeTimeZone';
import { recipientWants } from './lib/notificationQueue';
import { favoritedReport } from './notifications';
import { subAreaDriveCoordFor } from './subAreas';

/** Profiles a page of the walk reads. Each costs a band test, at most one look at their favorites, and one row. */
const FANOUT_PAGE_SIZE = 200;
/** What *nearby* means to someone who has picked neither distance in Settings. */
const NEARBY_UNSET: DriveTimeBand = 60;
/** An alert for the same accident can't have gone before this much ahead of it: a day's difference, and room. */
const SAME_ACCIDENT_LOOKBACK_MS = 2 * 24 * 3_600_000;
/** Alerts already sent about one lake since then, at most. Far past what one lake has in a week. */
const SENT_ALERTS_READ = 100;

/**
 * Alerts one person's reports may send in a day. An alert reaches everybody around, and accidents hours
 * apart or in different bays are each their own, so nothing else would stop someone making them up. Past
 * it a report is posted, shown and mailed to staff as ever, and tells people as an ordinary report does.
 */
export const ACCIDENT_ALERTS_PER_AUTHOR = 3;
const DAY_MS = 24 * 3_600_000;

const momentOf = (report: Doc<'reports'>) => ({
  ...(report.accident?.at !== undefined ? { at: report.accident.at } : {}),
  skateEndTime: report.skateEndTime,
  ...(report.subAreaId !== undefined ? { subAreaId: report.subAreaId } : {}),
});

/**
 * Whether an alert for this accident has already gone. A report that sent one counts for what it said then,
 * whatever became of it since: taken down, edited, or with the section taken out, people were told that.
 */
async function alreadyTold(ctx: MutationCtx, report: Doc<'reports'>): Promise<boolean> {
  const sent = await ctx.db
    .query('reports')
    .withIndex('by_water_body_accident_alerted', (q) =>
      q
        .eq('waterBodyId', report.waterBodyId)
        .gte('accidentAlertedAt', accidentHappenedAt(report) - SAME_ACCIDENT_LOOKBACK_MS),
    )
    .order('desc')
    .take(SENT_ALERTS_READ);
  const others = sent.filter((other) => other._id !== report._id);
  if (others.length === 0) return false;
  const timeZone = await lakeClock(ctx, await ctx.db.get(report.waterBodyId));
  return others.some((other) =>
    isSameAccident(momentOf(report), other.accidentAlertedFor ?? momentOf(other), timeZone),
  );
}

/** Have this person's reports sent all the alerts they may in a day? */
async function sentTheirShare(
  ctx: MutationCtx,
  authorId: Id<'profiles'>,
  now: number,
): Promise<boolean> {
  const sent = await ctx.db
    .query('reports')
    .withIndex('by_author_accident_alerted', (q) =>
      q.eq('authorId', authorId).gt('accidentAlertedAt', now - DAY_MS),
    )
    .take(ACCIDENT_ALERTS_PER_AUTHOR);
  return sent.length >= ACCIDENT_ALERTS_PER_AUTHOR;
}

/**
 * Settle whether a report's alert goes, five minutes after its section was added, and start sending it.
 *
 * Two people writing up one accident in the same five minutes send one: each decision reads the alerts
 * already sent on the lake and stamps its own report in one transaction, so of two that run together the
 * later sees the earlier's. A report taken down by then, or with the section gone, sends nothing and is
 * left unsettled, so an author who puts the section back that week is still heard, five minutes after that:
 * the decision lined up by an earlier adding leaves it to the later one's.
 */
export const decide = internalMutation({
  args: { reportId: v.id('reports'), addedAt: v.number() },
  handler: async (ctx, { reportId, addedAt }) => {
    const report = await ctx.db.get(reportId);
    if (report?.moderationStatus !== 'visible' || report.accident === undefined)
      return 'gone' as const;
    if (report.accidentAlertedAt !== undefined || report.accidentAlertSkippedAt !== undefined)
      return 'settled' as const;
    if ((report.accidentAddedAt ?? addedAt) > addedAt) return 'later' as const;
    const now = Date.now();
    const lake = await ctx.db.get(report.waterBodyId);
    if (
      lake === null ||
      standingOf(lake).standing === 'removed' ||
      !accidentIsNews(report.skateEndTime, addedAt) ||
      (await alreadyTold(ctx, report)) ||
      (await sentTheirShare(ctx, report.authorId, now))
    ) {
      await ctx.db.patch(reportId, { accidentAlertSkippedAt: now });
      return 'skipped' as const;
    }
    await ctx.db.patch(reportId, { accidentAlertedAt: now, accidentAlertedFor: momentOf(report) });
    await ctx.scheduler.runAfter(0, internal.accidentAlerts.fanOut, { reportId });
    return 'sent' as const;
  },
});

/** The larger of the distances this person picked in Settings for *nearby*, or an hour if neither. */
function nearbyMinutes(
  profile: Pick<Doc<'profiles'>, 'allRadiusMinutes' | 'greatRadiusMinutes'>,
): DriveTimeBand {
  const picked = [profile.allRadiusMinutes, profile.greatRadiusMinutes].filter(isDriveTimeBand);
  return picked.length === 0 ? NEARBY_UNSET : (Math.max(...picked) as DriveTimeBand);
}

/**
 * One page of the walk: up to `FANOUT_PAGE_SIZE` people, at most one row each, then the next page. Every
 * person is met once, so someone who qualifies by a favorite and by distance is told once. A block doesn't
 * matter either way: the alert names nobody, and it is about a place. *Nearby* is for a lake that is on
 * the map to skate; a favorite is told whatever its standing, short of removed.
 *
 * Bounded a page and self-continuing, like `fanOutNearbyNotifications`, and for the same reason: a cap
 * would be someone quietly not told.
 */
export const fanOut = internalMutation({
  args: { reportId: v.id('reports'), cursor: v.optional(v.string()) },
  handler: async (ctx, { reportId, cursor }) => {
    const report = await ctx.db.get(reportId);
    if (report?.moderationStatus !== 'visible' || report.accident === undefined)
      return { stopped: 'report_gone' as const };
    const lake = await ctx.db.get(report.waterBodyId);
    if (lake === null || standingOf(lake).standing === 'removed')
      return { stopped: 'body_gone' as const };
    const now = Date.now();
    const near = isActive(lake);
    const coord =
      (report.subAreaId === undefined ? null : await subAreaDriveCoordFor(ctx, report.subAreaId)) ??
      lake.centroid;
    const page = await ctx.db
      .query('profiles')
      .paginate({ cursor: cursor ?? null, numItems: FANOUT_PAGE_SIZE });

    let enqueued = 0;
    for (const person of page.page) {
      if (person._id === report.authorId || !recipientWants(person, 'accident_report')) continue;
      const { bands, origin } = viewerDriveTime(person, now);
      const nearby =
        near &&
        origin !== undefined &&
        bandWithinRadius(bandForCoord(coord, bands, origin), nearbyMinutes(person));
      if (!nearby && !(await favoritedReport(ctx, person._id, report))) continue;
      await ctx.db.insert('notificationQueue', {
        userId: person._id,
        waterBodyId: report.waterBodyId,
        kind: 'accident',
        type: 'accident_report',
        // One a report, never joined: two accidents on one lake are two pieces of news.
        coalesceKey: `${person._id}:${reportId}:accident`,
        latestReportId: reportId,
        latestAt: report.createdAt,
        reportIds: [reportId],
        count: 1,
        flushAfter: now,
        firstDueAt: now,
        createdAt: now,
      });
      enqueued++;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.accidentAlerts.fanOut, {
        reportId,
        cursor: page.continueCursor,
      });
    }
    return { enqueued, cursor: page.continueCursor, isDone: page.isDone };
  },
});
