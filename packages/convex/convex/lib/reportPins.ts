/**
 * **The pins a report made, dated by it** (founder, 2026-12-28). A hazard drawn in a report, or made from
 * its answers, was seen on that skate, so it carries the report's off-ice time and fades from then; the
 * spot where someone went through carries the accident's. When the author corrects either, the pin moves.
 *
 * Which pins those are is written on the pin (`hazards.drawnInReport`): the id of the report it was made
 * in, or, for one put on the map before its report was posted, that report's own key. A pin the author
 * marked out on the ice and added to the report later says neither: it was dated by the moment they stood
 * there, and keeps that. Someone else's pin is never here at all: a report takes only its author's.
 */

import {
  CROSSING_PAST_MESSAGE,
  deriveHazardLifecycle,
  freshnessRefusal,
  isPassageExpired,
  STALE_HAZARD_MESSAGE,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { hazardVotes } from './hazardVotes';

/** Pins one report can have. More than the cap on what one report files, with room for folded ones. */
export const PINS_READ = 100;

/** What a report says that dates its pins. */
export type DatingReport = Pick<
  Doc<'reports'>,
  '_id' | 'idempotencyKey' | 'reportTime' | 'skateEndTime'
> & { accident?: Pick<NonNullable<Doc<'reports'>['accident']>, 'at'> };

/** Was this pin made in this report, rather than out on the ice and added to it? */
export const madeIn = (
  pin: Pick<Doc<'hazards'>, 'drawnInReport'>,
  report: Pick<Doc<'reports'>, '_id' | 'idempotencyKey'>,
): boolean =>
  pin.drawnInReport !== undefined &&
  (pin.drawnInReport === report._id || pin.drawnInReport === report.idempotencyKey);

/** When a report says a pin of its own was seen: for the spot someone went in, when they did. */
const seenOn = (report: DatingReport, marked: boolean): number =>
  (marked ? report.accident?.at : undefined) ?? report.skateEndTime;

/**
 * That time, held to when the pin went up: one put on the map from the ice was seen by then, however long
 * they skated after, and never looks more lately seen than it was.
 */
const seenBy = (pin: Doc<'hazards'>, report: DatingReport, marked: boolean, now: number): number =>
  Math.min(seenOn(report, marked), Math.floor(pin._creationTime), now);

/**
 * After a report is written, or edited from `was`: every pin it made says when it says. The mark that
 * someone went through goes with its section (D503).
 *
 * **What moves is the pin's own date.** Its clock is worked out again from that date and everything people
 * have said since, so a confirmation newer than the report still holds and none is dropped; how many said
 * what, and whether it still stands, are not this write's to touch. Nobody is told.
 *
 * Left where they are: one its author took back, and one the community has cleared, whose record is closed.
 * One a moderator hid still moves, or putting it back would show a date the report no longer says.
 */
export async function followReport(
  ctx: MutationCtx,
  report: DatingReport,
  was: DatingReport | undefined,
  now: number,
): Promise<void> {
  const pins = await ctx.db
    .query('hazards')
    .withIndex('by_origin_report', (q) => q.eq('originReportId', report._id))
    .take(PINS_READ);
  const told = report.accident !== undefined || was?.accident !== undefined;
  for (const pin of pins) {
    const wasMarked = pin.wentThroughAt !== undefined && told;
    if (!wasMarked && !madeIn(pin, report)) continue;
    const marked = wasMarked && report.accident !== undefined;
    const at = seenBy(pin, report, marked, now);
    const patch: Partial<Doc<'hazards'>> = {};
    if (wasMarked) {
      // Still the report's once its mark has gone, so it goes on following.
      if (pin.drawnInReport !== report._id) patch.drawnInReport = report._id;
      const mark = marked ? at : undefined;
      if (pin.wentThroughAt !== mark) patch.wentThroughAt = mark;
    }
    const closed = pin.authorDeletedAt !== undefined || pin.status === 'archived';
    if (!closed && pin.firstReportedAt !== at) {
      const { lastConfirmedAt } = deriveHazardLifecycle(await hazardVotes(ctx, pin._id), {
        authorId: pin.createdByUserId,
        createdAt: at,
        priorStatus: pin.status,
      });
      // An edit to something else is never refused for a date it didn't touch.
      const changed =
        was === undefined ||
        seenOn(was, was.accident !== undefined && wasMarked) !== seenOn(report, marked);
      if (changed) assertMayMove(pin, lastConfirmedAt, report, was, now);
      patch.firstReportedAt = at;
      if (lastConfirmedAt !== pin.lastConfirmedAt) {
        patch.lastConfirmedAt = lastConfirmedAt;
        // The weather was added up from the old date (`recomputeLifecycle` drops it the same way).
        patch.decayMultiplier = undefined;
        patch.snowHidden = undefined;
        patch.weatherAdjustedAt = undefined;
      }
    }
    if (Object.keys(patch).length > 0) await ctx.db.patch(pin._id, patch);
  }
}

/**
 * The bounds a hazard's date is held to when it is drawn, asked again when its report moves it: no older
 * than a report could be on the day this one was posted, and never a crossing taken off the map by its
 * date alone. (Never in the future either: the report's own rules refuse that, and `now` caps the rest.)
 * Only for a pin people can see: one that isn't up can't be taken down.
 */
function assertMayMove(
  pin: Doc<'hazards'>,
  lastConfirmedAt: number,
  report: DatingReport,
  was: DatingReport | undefined,
  now: number,
): void {
  if (pin.moderationStatus !== 'visible' || pin.mergedIntoHazardId !== undefined) return;
  // A new report too old to post is refused as one, in its own words.
  if (
    was !== undefined &&
    was.skateEndTime !== report.skateEndTime &&
    freshnessRefusal(report.skateEndTime, report.reportTime) === 'too_old'
  )
    throw new ConvexError(STALE_HAZARD_MESSAGE);
  if (
    isPassageExpired(pin.type, lastConfirmedAt, now) &&
    !isPassageExpired(pin.type, pin.lastConfirmedAt, now)
  )
    throw new ConvexError(CROSSING_PAST_MESSAGE);
}

/**
 * A pin put on the map before its report took it may have been folded into another since: someone else's,
 * which the report can't take, or one of the author's own. The author's pin underneath still belongs to the
 * report when it was made in it or marks where someone went through, so it takes the report's date, and the
 * mark goes if the report does. Only one on the report's own lake, as with any pin a report takes
 * (`isBundleableHazard`). Answers how many of those it made: each is something the author saw, whoever's
 * pin draws it now.
 */
export async function claimFolded(
  ctx: MutationCtx,
  ids: readonly Id<'hazards'>[],
  report: Pick<Doc<'reports'>, '_id' | 'authorId' | 'waterBodyId' | 'idempotencyKey'>,
): Promise<number> {
  let made = 0;
  for (const id of ids) {
    const sent = await ctx.db.get(id);
    if (sent === null) continue;
    const folded = await ctx.db
      .query('hazards')
      .withIndex('by_merged_into', (q) => q.eq('mergedIntoHazardId', id))
      .take(PINS_READ);
    for (const pin of [sent, ...folded]) {
      if (
        pin.createdByUserId !== report.authorId ||
        pin.waterBodyId !== report.waterBodyId ||
        pin.mergedIntoHazardId === undefined ||
        pin.originReportId !== undefined
      )
        continue;
      const own = madeIn(pin, report);
      if (!own && pin.wentThroughAt === undefined) continue;
      await ctx.db.patch(pin._id, { originReportId: report._id });
      if (own && pin.moderationStatus === 'visible') made++;
    }
  }
  return made;
}
