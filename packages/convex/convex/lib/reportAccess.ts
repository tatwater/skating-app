/**
 * **What a report says of its launch and lot, kept in step with the report** (D197, D538). The conditions
 * its author picks, and the problems they name (D743), go up as access alerts naming the report. They are part of what one person saw on one
 * day: when the author corrects the day they carry the new one, and when the author corrects what they
 * found, so do they.
 */

import {
  ACCESS_ALERT_NOTE_MAX_CHARS,
  ACCESS_NOTE_ABOUT,
  ACCESS_NOTE_NEEDED,
  ACCESS_REPORT_PROBLEMS,
  type AccessAlertVote,
  type AccessReportReason,
  accessAlertExpiryFor,
  accessAlertKindOf,
  accessConditionTarget,
  accessReasonNeedsNote,
  deriveAccessAlertLifecycle,
  isAccessReportReason,
  isMinor,
  type ReportAccess,
  seasonEndMs,
  seasonOf,
  tooLongMessage,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { MAX_ALERTS_PER_REPORT } from './accessLimits';
import { applyRetraction } from './alertRetraction';
import { ACCESS_REPORT_REASONS } from './enums';
import { lineHidden } from './hiddenSpot';
import { hasOpenFlag } from './openFlags';
import { literals } from './validators';

/** The report shows nobody where they got on (`showPutIn`), so what it found there can't say the hour. */
export const keepsPutInBack = (report: Pick<Doc<'reports'>, 'showPutIn'>): boolean =>
  report.showPutIn === false;

/** Did they mark where they got on themselves, at no launch the lake lists? */
export const gotOnByHand = (report: Pick<Doc<'reports'>, 'pointPlaced' | 'putInId'>): boolean =>
  report.pointPlaced === true && report.putInId === undefined;

/** What an edit says they found getting on: all of it, or none. Absent leaves what is there alone. */
export const reportAccessArgs = v.object({
  conditions: v.array(literals(ACCESS_REPORT_REASONS)),
  note: v.optional(v.string()),
  /** What the note is about. Absent from an app from before this was asked. */
  noteAbout: v.optional(literals(ACCESS_NOTE_ABOUT)),
  /**
   * What the sheet had a chip for, so an app from before one never takes off what it couldn't show: a locked
   * gate its author never saw there. Absent, it knew the ones there were before this was asked.
   */
  offers: v.optional(v.array(literals(ACCESS_REPORT_REASONS))),
});

/** What an edit knew of before `offers`: all but what came with the report's problems (D743). */
const OFFERED_BEFORE: readonly AccessReportReason[] = ACCESS_REPORT_REASONS.filter(
  (reason) =>
    reason !== 'lot_plowed' && !(ACCESS_REPORT_PROBLEMS as readonly string[]).includes(reason),
);

/**
 * A report's own alerts still standing for something: everything but what was taken back. The index skips
 * those, and doesn't count them: a report edited often leaves many, and they mustn't push out what stands.
 * Every other status sorts before `retracted` (`accessAlerts.test.ts` holds it to that).
 */
export async function alertsOfReport(
  ctx: QueryCtx,
  reportId: Id<'reports'>,
): Promise<Doc<'accessAlerts'>[]> {
  const standing = await ctx.db
    .query('accessAlerts')
    .withIndex('by_report', (q) => q.eq('reportId', reportId).lt('status', 'retracted'))
    .take(MAX_ALERTS_PER_REPORT);
  // In the order they were filed, whatever has become of each.
  return standing.sort((a, b) => a._creationTime - b._creationTime).flatMap(lessLineTakenBack);
}

/** An alert as it stands without a line that went back to its report: nothing, when the line was all of it. */
export function lessLineTakenBack(alert: Doc<'accessAlerts'>): Doc<'accessAlerts'>[] {
  if (alert.lineTakenBack !== true) return [alert];
  return accessReasonNeedsNote(alert.reason) ? [] : [{ ...alert, note: undefined }];
}

/**
 * For a moderator putting an alert back up: its report may have hidden the launch while it was down, where no
 * edit reaches, and then its line about the spot isn't put back with it.
 */
export const lineHiddenSince = (
  alert: Doc<'accessAlerts'>,
  report: Doc<'reports'> | null,
): { lineTakenBack?: true } =>
  alert.noteOfSpot === true && report !== null && keepsPutInBack(report)
    ? { lineTakenBack: true }
    : {};

/**
 * The author's one line, as Edit opens on it. It goes with every condition, but one a moderator pinned
 * keeps the words it was pinned with, so the line is read off the others while there are any.
 */
export function accessNoteOf(alerts: readonly Doc<'accessAlerts'>[]): string | undefined {
  const conditions = alerts.filter((alert) => isAccessReportReason(alert.reason));
  const theirs = conditions.filter((alert) => alert.status !== 'official');
  return (theirs.length > 0 ? theirs : conditions).find((alert) => alert.note)?.note;
}

const seenOn = (report: Pick<Doc<'reports'>, 'skateEndTime'>, now: number) =>
  Math.min(report.skateEndTime, now);

/**
 * The report's day was corrected: what it found at the launch was found on that day too. Each alert's own
 * date moves, and its clock is worked out again from that and from what people have said since, so a
 * confirmation newer than the report still holds. One that had only run out comes back if the new day
 * leaves it time. One the community or its author closed stays closed, and a moderator's pin has no clock.
 */
async function followDay(
  ctx: MutationCtx,
  alert: Doc<'accessAlerts'>,
  at: number,
  now: number,
): Promise<void> {
  if (alert.createdAt === at) return;
  const season = seasonOf(at);
  const moved = { createdAt: at, season };
  if (alert.status !== 'active' && alert.status !== 'expired') {
    await ctx.db.patch(alert._id, moved);
    return;
  }
  const votes = await ctx.db
    .query('accessAlertVotes')
    .withIndex('by_alert', (q) => q.eq('accessAlertId', alert._id))
    .collect();
  const next = deriveAccessAlertLifecycle(
    { ...alert, createdAt: at, status: 'active' },
    votes.map(
      ({ userId, verdict, observedAt }): AccessAlertVote => ({ userId, verdict, observedAt }),
    ),
    seasonEndMs(season),
  );
  const { status, expiresAt } = next;
  if (status === 'active' && expiresAt !== undefined && expiresAt <= now)
    await ctx.db.patch(alert._id, { ...moved, status: 'expired', expiresAt });
  else await ctx.db.patch(alert._id, { ...moved, status, expiresAt });
}

/** How far back an alert's history is read for a pin, before it is treated as having one. */
const PIN_HISTORY_READ = 50;

/** Did a moderator ever stand behind it? One whose history is too long to read counts as if they had. */
export async function pinnedEver(ctx: QueryCtx, alert: Doc<'accessAlerts'>): Promise<boolean> {
  if (alert.status === 'official') return true;
  const history = await ctx.db
    .query('moderationActions')
    .withIndex('by_target', (q) => q.eq('targetType', 'accessAlert').eq('targetId', alert._id))
    .take(PIN_HISTORY_READ);
  // An undone pin was "I didn't mean to", as on the lake's page (`accessAlerts.retract`).
  const undone = new Set(history.flatMap((row) => row.undoesActionId ?? []));
  return (
    history.length === PIN_HISTORY_READ ||
    history.some((row) => row.action === 'pin_access_alert' && !undone.has(row._id))
  );
}

/**
 * Taken off the report by its author. A claim still going is taken back, as they could from the lake's
 * page (D248). One a moderator has stood behind, or that is over, is everyone's record by now: it stays as
 * it is and only the report stops saying it.
 */
async function takeOff(
  ctx: MutationCtx,
  alert: Doc<'accessAlerts'>,
  dayOnly: boolean,
  /** Staff have a place hidden that the report named (`lineHidden`). */
  kept: boolean,
  now: number,
): Promise<void> {
  if (alert.status === 'active' && !(await pinnedEver(ctx, alert)))
    await applyRetraction(ctx, alert, alert.createdByUserId, now);
  // Nothing can ask the report after this, so whether to say the hour goes on the alert. Nor can hiding the
  // launch later reach it, so a line about the spot doesn't stay up on it, nor one nobody else was being told.
  else
    await ctx.db.patch(alert._id, {
      reportId: undefined,
      dayOnly,
      ...(alert.noteOfSpot || kept ? { lineTakenBack: true as const } : {}),
    });
}

/**
 * The launch is hidden now, so what was filed about a spot its author placed comes off the lake's page (the
 * founder, 2027-01-01), whoever has pinned or answered it. What else they found stays up. The report keeps the
 * words (`reports.update`), and showing the launch again doesn't file them.
 */
async function takeLinesBack(
  ctx: MutationCtx,
  standing: readonly Doc<'accessAlerts'>[],
  now: number,
): Promise<Doc<'accessAlerts'>[]> {
  const left: Doc<'accessAlerts'>[] = [];
  for (const alert of standing) {
    if (alert.noteOfSpot !== true || alert.note === undefined) left.push(alert);
    // The line by itself is a claim taken back, as its author could from the lake's page.
    else if (
      accessReasonNeedsNote(alert.reason) &&
      alert.status === 'active' &&
      !(await pinnedEver(ctx, alert))
    )
      await applyRetraction(ctx, alert, alert.createdByUserId, now);
    else {
      await ctx.db.patch(alert._id, { lineTakenBack: true });
      left.push(...lessLineTakenBack({ ...alert, lineTakenBack: true }));
    }
  }
  return left;
}

const targetOf = (alert: Pick<Doc<'accessAlerts'>, 'putInId' | 'parkingAreaId' | 'reason'>) =>
  `${alert.parkingAreaId ?? alert.putInId}:${alert.reason}`;

/**
 * A line by itself is all its words (D620), so what people have said of the old ones is no answer to new
 * ones: "Still true" would stand behind words nobody read, and one that is over would keep them down.
 */
const answeredAsWorded = (
  alert: Pick<Doc<'accessAlerts'>, 'reason' | 'status' | 'confirmCount' | 'denyCount'>,
): boolean =>
  accessReasonNeedsNote(alert.reason) &&
  (alert.status === 'official' ||
    alert.status === 'resolved' ||
    alert.confirmCount + alert.denyCount > 0);

/**
 * After a report is edited from `was`: what it found at the launch says what the report now says. `access`
 * is all of it as the author left it, or absent from a sheet that didn't ask, and then only the day moves.
 *
 * What is no longer said is taken off, what is newly said goes up dated by the report, and a line that was
 * changed is changed. One left as Edit opened on it changes nobody's words. Two lines are never rewritten: one
 * a moderator pinned, since those are the words they stood behind, and one someone has flagged, which is taken
 * back whole and filed again, so what was flagged is still there to be read. A line by itself is filed again
 * too once anybody has answered it (`answeredAsWorded`). Nobody is told of any of it.
 */
export async function followReportAccess(
  ctx: MutationCtx,
  profile: Doc<'profiles'>,
  report: Doc<'reports'>,
  was: Doc<'reports'>,
  access: (Omit<ReportAccess, 'noteAbout'> & { noteOfSpot: boolean }) | undefined,
  now: number,
): Promise<void> {
  const dayOnly = keepsPutInBack(report);
  const switched = dayOnly !== keepsPutInBack(was);
  if (access === undefined && report.skateEndTime === was.skateEndTime && !switched) return;
  const at = seenOn(report, now);
  const filed = await alertsOfReport(ctx, report._id);
  // By the places it named until now: this edit may be what takes the hidden one off it.
  const kept = filed.length > 0 && (await lineHidden(ctx, was));
  if (switched) for (const alert of filed) await ctx.db.patch(alert._id, { dayOnly });
  const standing = dayOnly ? await takeLinesBack(ctx, filed, now) : filed;
  if (access === undefined) {
    for (const alert of standing) await followDay(ctx, alert, at, now);
    return;
  }

  const note = access.note?.trim() || undefined;
  const tooLong = tooLongMessage('The line for the next skater', note, ACCESS_ALERT_NOTE_MAX_CHARS);
  if (tooLong !== null) throw new ConvexError(tooLong);
  if (note === undefined && access.conditions.some(accessReasonNeedsNote))
    throw new ConvexError(ACCESS_NOTE_NEEDED);

  const words = {
    note,
    noteOfSpot: access.noteOfSpot ? (true as const) : undefined,
    lineTakenBack: undefined,
  };
  const offered = new Set([...(access.offers ?? OFFERED_BEFORE), ...access.conditions]);
  const sameNote = note === accessNoteOf(standing);
  const wanted = new Map(
    access.conditions.flatMap((reason) => {
      const target = accessConditionTarget(reason, report);
      return target === null ? [] : [[targetOf({ ...idsOf(target), reason }), { target, reason }]];
    }),
  );
  for (const alert of standing) {
    const key = targetOf(alert);
    // The sheet has no chip for it, so it's never the sheet's to take off.
    if (!isAccessReportReason(alert.reason) || !offered.has(alert.reason))
      await followDay(ctx, alert, at, now);
    else if (!wanted.has(key)) await takeOff(ctx, alert, dayOnly, kept, now);
    else if (sameNote || alert.note === note) {
      wanted.delete(key);
      await followDay(ctx, alert, at, now);
    } else if (answeredAsWorded(alert)) await takeOff(ctx, alert, dayOnly, kept, now);
    else if (alert.status === 'official') {
      wanted.delete(key);
      await followDay(ctx, alert, at, now);
    } else if (await hasOpenFlag(ctx, 'accessAlert', alert._id))
      await takeOff(ctx, alert, dayOnly, kept, now);
    else {
      wanted.delete(key);
      await ctx.db.patch(alert._id, words);
      await followDay(ctx, alert, at, now);
    }
  }
  if (wanted.size === 0) return;
  if (isMinor(profile.dateOfBirth, now))
    throw new ConvexError('Users under 18 cannot post access alerts');
  const season = seasonOf(at);
  for (const { target, reason } of wanted.values()) {
    await assertStillThere(ctx, idsOf(target));
    await ctx.db.insert('accessAlerts', {
      targetType: target.targetType,
      ...idsOf(target),
      waterBodyId: report.waterBodyId,
      reason,
      kind: accessAlertKindOf(reason),
      ...words,
      createdByUserId: profile._id,
      reportId: report._id,
      dayOnly,
      createdAt: at,
      season,
      expiresAt: accessAlertExpiryFor(at, seasonEndMs(season)),
      status: 'active',
      confirmCount: 0,
      denyCount: 0,
    });
  }
}

/** The one place a condition is about, as the row holds it. Its id came off the report's own row. */
function idsOf(target: NonNullable<ReturnType<typeof accessConditionTarget>>) {
  return target.targetType === 'put_in'
    ? { putInId: target.putInId as Id<'putIns'> }
    : { parkingAreaId: target.parkingAreaId as Id<'parkingAreas'> };
}

/** A report keeps a lot that has since been hidden, but nothing new goes up about one nobody can see. */
async function assertStillThere(ctx: MutationCtx, ids: ReturnType<typeof idsOf>): Promise<void> {
  const place = await ctx.db.get(
    (ids.putInId ?? ids.parkingAreaId) as Id<'putIns' | 'parkingAreas'>,
  );
  if (place?.status !== 'visible') {
    throw new ConvexError({
      code: 'invalid_report',
      message: `The ${ids.putInId === undefined ? 'parking lot' : 'launch'} you picked isn’t listed for this lake any more. Pick another one.`,
      errors: ['access: names a place that is not listed'],
    });
  }
}
