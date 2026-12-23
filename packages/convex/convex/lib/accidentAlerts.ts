/**
 * **When a report first says someone went through the ice** (D503): staff are mailed at once, and its one
 * alert is lined up to be decided five minutes on (`accidentAlerts.decide`), long enough to undo a mistap.
 */

import { accidentIsNews, givenNameOf, isGraveOutcome } from '@skating/core';
import { internal } from '../_generated/api';
import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { accidentHappenedAt } from './accidentNotices';
import { isSeedProfile } from './seedPeople';
import { accidentReportAlert } from './staffAlerts';

/** The quiet window before the alert is decided: longer than a favorite's, since this one can't be undone. */
export const ACCIDENT_SETTLE_MS = 5 * 60_000;
/** Past this an alert still undecided never will be, and nothing waits on it any longer. */
const UNDECIDED_FOR_MS = 2 * ACCIDENT_SETTLE_MS;

/** Where a report's own accident alert stands, for the notices that would say the same thing. */
export function accidentAlertState(
  report: Pick<
    Doc<'reports'>,
    'accidentAlertedAt' | 'accidentAlertSkippedAt' | 'createdAt' | 'editedAt'
  >,
  now: number,
): 'waiting' | 'sent' | 'none' {
  if (report.accidentAlertedAt !== undefined) return 'sent';
  if (report.accidentAlertSkippedAt !== undefined) return 'none';
  const written = Math.max(report.createdAt, report.editedAt ?? 0);
  return now - written < UNDECIDED_FOR_MS ? 'waiting' : 'none';
}

/**
 * A report was posted with the section, or an edit just added it. Each half happens once in a report's
 * life: the section taken out and put back mails no one again, and sends nothing again. A fake person's
 * report from the dev seed is news to no one (D287).
 */
export async function noteAccident(
  ctx: MutationCtx,
  report: Doc<'reports'>,
  author: Doc<'profiles'>,
  lake: Pick<Doc<'waterBodies'>, 'name'> | null,
  now: number,
): Promise<void> {
  if (report.accident === undefined || isSeedProfile(author)) return;
  await mailStaff(ctx, report, author, lake);
  if (report.accidentAlertedAt !== undefined || report.accidentAlertSkippedAt !== undefined) return;
  if (!accidentIsNews(report.skateEndTime, now)) {
    await ctx.db.patch(report._id, { accidentAlertSkippedAt: now });
    return;
  }
  await ctx.db.patch(report._id, { accidentAddedAt: now });
  await ctx.scheduler.runAfter(ACCIDENT_SETTLE_MS, internal.accidentAlerts.decide, {
    reportId: report._id,
    addedAt: now,
  });
}

/**
 * Mail staff what they haven't been told of this report: that it was posted, that someone was badly hurt,
 * that someone died. Each goes once, so an answer changed back and forth can't fill their inboxes.
 */
async function mailStaff(
  ctx: MutationCtx,
  report: Doc<'reports'>,
  author: Doc<'profiles'>,
  lake: Pick<Doc<'waterBodies'>, 'name'> | null,
): Promise<void> {
  const { accident } = report;
  if (accident === undefined) return;
  const told = report.accidentStaffMailed ?? [];
  const { outcome } = accident;
  const news = outcome === 'serious' || outcome === 'died' ? outcome : 'posted';
  if (told.includes(news) || (news === 'posted' && told.length > 0)) return;
  await ctx.db.patch(report._id, { accidentStaffMailed: [...told, news] });
  await ctx.scheduler.runAfter(0, internal.operatorAlerts.broadcastToStaff, {
    hud: accidentReportAlert({
      reportId: report._id,
      lake: lake?.name ?? 'an unknown lake',
      ...(report.subAreaName !== undefined ? { subArea: report.subAreaName } : {}),
      at: accidentHappenedAt(report),
      roughTime: accident.at === undefined,
      who: accident.who,
      ...(accident.outcome !== undefined ? { outcome: accident.outcome } : {}),
      author: author.displayName,
      firstName: givenNameOf(author),
      added: report.editedAt !== undefined,
    }),
    kind: 'accidentReport',
    ref: `report:${report._id}`,
  });
}

/**
 * An edit that now says someone was badly hurt, or that they died, mails staff again: it is the answer they
 * most need to act on, and it may come a day after the report did. Nobody else is told, then or ever.
 */
export async function noteTurnedGrave(
  ctx: MutationCtx,
  report: Doc<'reports'>,
  author: Doc<'profiles'>,
  lake: Pick<Doc<'waterBodies'>, 'name'> | null,
): Promise<void> {
  if (!isGraveOutcome(report.accident?.outcome) || isSeedProfile(author)) return;
  await mailStaff(ctx, report, author, lake);
}
