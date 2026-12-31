/**
 * **Someone went through the ice** (D503): the reads and writes that belong to an accident report alone.
 * The section itself is written with the report (`reports.create`, `posts.create`, `reports.update`), and
 * its pin with the hazard; the rules and every word are core's (`accident.ts`).
 */

import {
  ACCIDENT_OUTCOMES,
  type Accident,
  accidentInputOf,
  accidentStrip,
  bandForCoord,
  type FeedCardData,
  haversineMeters,
  hazardCenterPoint,
  isFavoriteReport,
  type LatLng,
  SAME_PLACE_M,
  validateAccident,
  viewerDriveTime,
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
import {
  accidentHappenedAt,
  endAccidentNotice,
  hideAccidentNotice,
  inAccidentStrip,
  promotedAccidents,
} from './lib/accidentNotices';
import { typed, writeAudit } from './lib/audit';
import { getCurrentProfile, requireCapability, requireContributor } from './lib/auth';
import { resolveSurvivor } from './lib/bodies';
import { type BodyInfo, bodyInfoFor, type FeedCardCaches, toFeedCard } from './lib/feedCards';
import { lakeClock, lakeTimeZone } from './lib/lakeTimeZone';
import { PINS_READ } from './lib/reportPins';
import { loadBlockedAuthorIds } from './lib/reportVisibility';
import { recordRevision, reportSnapshotOf } from './lib/revisions';
import { signedOut } from './lib/signedIn';
import { literals } from './lib/validators';
import { subAreaDriveCoordFor } from './subAreas';
import { loadFavorites } from './waterBodyFavorites';

/** What a lake's page says of a recent one: when it was, and the report to read. */
export interface BodyAccident {
  reportId: Id<'reports'>;
  /** When it happened, as `accidentWhen` reads it; `at` is absent when the author wasn't sure. */
  at?: number;
  skateEndTime: number;
  timeZone: string;
}

/**
 * Whether this viewer could drive there: inside their farthest drive-time band, or anywhere for someone
 * with no home to drive from. Only a lake on the map to skate, as every *near you* asks.
 */
async function withinDrive(
  ctx: QueryCtx,
  viewer: Doc<'profiles'>,
  report: Doc<'reports'>,
  lake: BodyInfo,
  now: number,
): Promise<boolean> {
  if (lake.standing !== 'active') return false;
  const { bands, origin } = viewerDriveTime(viewer, now);
  if (origin === undefined) return true;
  const coord =
    (report.subAreaId === undefined ? null : await subAreaDriveCoordFor(ctx, report.subAreaId)) ??
    lake.centroid;
  return bandForCoord(coord, bands, origin) !== null;
}

/**
 * The strip above Latest: at most two cards, one a lake, newest accident first (`accidentStrip`), on
 * lakes the viewer favorited or could drive to. Empty signed out. A blocked author's stays out of it, and
 * in the feed below.
 */
export const strip = query({
  args: {},
  handler: async (ctx): Promise<FeedCardData[]> => {
    if (await signedOut(ctx)) return [];
    const viewer = await getCurrentProfile(ctx);
    if (!viewer) return [];
    const now = Date.now();
    const blocked = await loadBlockedAuthorIds(ctx, viewer._id);
    const promoted = await promotedAccidents(ctx, now, (r) => !blocked.has(r.authorId));
    if (promoted.length === 0) return [];
    const favorites = await loadFavorites(ctx, viewer._id);
    const caches: FeedCardCaches = { bodyInfo: new Map(), authors: new Map(), viewer };
    const rows: { waterBodyId: string; happenedAt: number; report: Doc<'reports'> }[] = [];
    for (const report of promoted) {
      const lake = await bodyInfoFor(ctx, report.waterBodyId, caches.bodyInfo);
      if (lake.standing === 'removed' || lake.standing === 'unlisted') continue;
      if (
        !isFavoriteReport(favorites, report) &&
        !(await withinDrive(ctx, viewer, report, lake, now))
      )
        continue;
      rows.push({
        waterBodyId: report.waterBodyId,
        happenedAt: accidentHappenedAt(report),
        report,
      });
    }
    const cards: FeedCardData[] = [];
    for (const { report } of accidentStrip(rows)) {
      cards.push(await toFeedCard(ctx, report, caches, { blocked, favorites }, now));
    }
    return cards;
  },
});

/**
 * The newest accident on a lake while the strip would still show it, or `null`. Signed out, always
 * `null`: reports are for signed-in readers. It shows to someone who has blocked the author too: it names
 * nobody, and what it says is about the lake (D3).
 */
export const forBody = query({
  args: { waterBodyId: v.id('waterBodies') },
  handler: async (ctx, { waterBodyId }): Promise<BodyAccident | null> => {
    if (await signedOut(ctx)) return null;
    const lake = await resolveSurvivor(ctx, waterBodyId);
    if (!lake) return null;
    const here = await promotedAccidents(ctx, Date.now(), (r) => r.waterBodyId === lake._id);
    const newest = here.sort((a, b) => accidentHappenedAt(b) - accidentHappenedAt(a))[0];
    if (newest?.accident === undefined) return null;
    return {
      reportId: newest._id,
      ...(newest.accident.at !== undefined ? { at: newest.accident.at } : {}),
      skateEndTime: newest.skateEndTime,
      timeZone: await lakeClock(ctx, lake),
    };
  },
});

/** A notice has run out (`lib/accidentNotices`): written, so every page still showing it reads again. */
export const endNotice = internalMutation({
  args: { id: v.id('accidentNotices') },
  handler: async (ctx, { id }): Promise<null> => {
    await endAccidentNotice(ctx, id, Date.now());
    return null;
  },
});

/** *What happened* as staff read it: every answer, and where the report stands. */
export interface StaffAccident {
  accident: Accident;
  skateEndTime: number;
  /** The lake's clock, or `null` when it isn't known. */
  timeZone: string | null;
  /** The strip above Latest could still show it, so there is something to take it out of. */
  inStrip: boolean;
  /** Each time the author moved the spot (D563), oldest first: when, and from where to where. */
  spotMoves: SpotMove[];
}

/** One move of the spot where someone went through. */
export interface SpotMove {
  at: number;
  from: LatLng;
  to: LatLng;
  meters: number;
}

/** Moves read for one spot. More than the day and the hourly limit on moving one leave room for. */
const SPOT_MOVES_READ = 200;

/**
 * Where a report's spot has been. Each move kept where it was before (`contentRevisions`), so the next one
 * along, and the pin itself for the last, is where it went.
 */
async function spotMovesOf(ctx: QueryCtx, reportId: Id<'reports'>): Promise<SpotMove[]> {
  const pins = await ctx.db
    .query('hazards')
    .withIndex('by_origin_report', (q) => q.eq('originReportId', reportId))
    .take(PINS_READ);
  const moves: SpotMove[] = [];
  for (const pin of pins) {
    if (pin.wentThroughAt === undefined || pin.movedAt === undefined) continue;
    const before = await ctx.db
      .query('contentRevisions')
      .withIndex('by_target', (q) => q.eq('targetType', 'hazard').eq('targetId', pin._id))
      .take(SPOT_MOVES_READ);
    before.sort((a, b) => a.replacedAt - b.replacedAt);
    before.forEach((row, i) => {
      const next = before[i + 1]?.snapshot ?? pin;
      const from = hazardCenterPoint((row.snapshot as Partial<Doc<'hazards'>>).geometry);
      const to = hazardCenterPoint((next as Partial<Doc<'hazards'>>).geometry);
      if (from === null || to === null) return;
      const meters = haversineMeters(from, to);
      if (meters >= SAME_PLACE_M) moves.push({ at: row.replacedAt, from, to, meters });
    });
  }
  return moves.sort((a, b) => a.at - b.at);
}

/**
 * One report's accident for staff, on a report hidden or removed too: that is when how everyone is
 * matters most, and `reports.get` answers a hidden one with nothing. `null` when there's no section on it.
 */
export const forStaff = query({
  args: { reportId: v.id('reports') },
  handler: async (ctx, { reportId }): Promise<StaffAccident | null> => {
    await requireCapability(ctx, 'content.read');
    const report = await ctx.db.get(reportId);
    if (report?.accident === undefined) return null;
    const lake = await resolveSurvivor(ctx, report.waterBodyId);
    return {
      accident: report.accident,
      skateEndTime: report.skateEndTime,
      timeZone: lake ? await lakeTimeZone(ctx, lake) : null,
      inStrip:
        report.moderationStatus === 'visible' && (await inAccidentStrip(ctx, reportId, Date.now())),
      spotMoves: await spotMovesOf(ctx, reportId),
    };
  },
});

/** A report, with the section on it, or the refusal. */
async function accidentReport(
  ctx: MutationCtx,
  reportId: Id<'reports'>,
): Promise<Doc<'reports'> & { accident: NonNullable<Doc<'reports'>['accident']> }> {
  const report = await ctx.db.get(reportId);
  if (!report) throw new ConvexError('Report not found');
  const { accident } = report;
  if (accident === undefined) throw new ConvexError('This report doesn’t say anyone went through');
  return { ...report, accident };
}

/**
 * The author adds, changes or clears (`null`) who helped, any time later, without editing the report: it
 * is not marked *Edited*, and the words carry their own date instead. What they said before is kept for
 * moderators, as an edit's is.
 */
export const setRescue = mutation({
  args: { reportId: v.id('reports'), rescue: v.union(v.string(), v.null()) },
  handler: async (ctx, { reportId, rescue }): Promise<null> => {
    const profile = await requireContributor(ctx);
    const report = await accidentReport(ctx, reportId);
    if (report.authorId !== profile._id)
      throw new ConvexError('Only the author can say who helped');
    if (report.moderationStatus !== 'visible')
      throw new ConvexError('This report has been moderated and can no longer be edited');
    const errors: { field: string; message: string }[] = [];
    // The section's own rule for these words, asked of them alone: nothing else here is being changed.
    const checked = validateAccident(
      { who: accidentInputOf(report.accident).who, ...(rescue !== null ? { rescue } : {}) },
      report.skateEndTime,
      errors,
    );
    if (checked === undefined) {
      throw new ConvexError({
        code: 'invalid_report',
        errors: errors.map((e) => `${e.field}: ${e.message}`),
      });
    }
    const text = checked.rescue;
    if (text === report.accident.rescue?.text) return null;
    const now = Date.now();
    await recordRevision(
      ctx,
      { targetType: 'report', targetId: reportId, snapshot: reportSnapshotOf(report) },
      profile._id,
      now,
    );
    const { rescue: _was, ...rest } = report.accident;
    await ctx.db.patch(reportId, {
      accident: { ...rest, ...(text !== undefined ? { rescue: { text, updatedAt: now } } : {}) },
      updatedAt: now,
    });
    return null;
  },
});

/** A staff reason as typed, or the lever's own words when none was given. */
const reasonOr = (reason: string | undefined, fallback: string) =>
  typed(reason?.trim() || fallback);

/**
 * Staff clear the rescue words, for someone named there who asks to be left out. This keeps no copy of
 * them, in the audit row or as an earlier version; one an earlier edit of the author's kept stays with it,
 * which only staff can read.
 */
export const clearRescue = mutation({
  args: { reportId: v.id('reports'), reason: v.optional(v.string()) },
  handler: async (ctx, { reportId, reason }): Promise<null> => {
    const me = await requireCapability(ctx, 'content.moderate');
    const report = await accidentReport(ctx, reportId);
    if (report.accident.rescue === undefined)
      throw new ConvexError('There are no words about who helped to clear');
    const { rescue: _gone, ...rest } = report.accident;
    const now = Date.now();
    await ctx.db.patch(reportId, { accident: rest, updatedAt: now });
    await writeAudit(ctx, {
      actorId: me._id,
      action: 'clear_rescue_words',
      targetType: 'report',
      targetId: reportId,
      reason: reasonOr(reason, 'Cleared the words about who helped'),
      createdAt: now,
    });
    return null;
  },
});

/** Staff take a report out of the strip, and its lake's line, without hiding it. */
export const hideFromStrip = mutation({
  args: { reportId: v.id('reports'), reason: v.optional(v.string()) },
  handler: async (ctx, { reportId, reason }): Promise<null> => {
    const me = await requireCapability(ctx, 'content.moderate');
    await accidentReport(ctx, reportId);
    const now = Date.now();
    if (!(await hideAccidentNotice(ctx, reportId, now)))
      throw new ConvexError('This report isn’t in the strip above Latest');
    await writeAudit(ctx, {
      actorId: me._id,
      action: 'hide_from_strip',
      targetType: 'report',
      targetId: reportId,
      reason: reasonOr(reason, 'Taken out of the strip above Latest'),
      createdAt: now,
    });
    return null;
  },
});

/**
 * Staff let readers see how everyone is, where that would help the community, and say why: it sets
 * aside what the author was told, so a reason is always kept. It is on the report's own page and nowhere
 * else, and tells nobody. `outcome` is the answer whoever pressed it was reading: one the author has
 * changed since is refused, since it may be the news a family hasn't had yet.
 */
export const showOutcome = mutation({
  args: { reportId: v.id('reports'), outcome: literals(ACCIDENT_OUTCOMES), reason: v.string() },
  handler: async (ctx, { reportId, outcome, reason }): Promise<null> => {
    const me = await requireCapability(ctx, 'content.moderate');
    const { accident } = await accidentReport(ctx, reportId);
    if (accident.outcome !== outcome)
      throw new ConvexError('They’ve changed their answer. Read it again before you show it.');
    if (accident.outcomeShown === true) throw new ConvexError('The report already shows it');
    if (reason.trim() === '') throw new ConvexError('Say why sharing it helps');
    const now = Date.now();
    await ctx.db.patch(reportId, { accident: { ...accident, outcomeShown: true }, updatedAt: now });
    await writeAudit(ctx, {
      actorId: me._id,
      action: 'show_accident_outcome',
      targetType: 'report',
      targetId: reportId,
      reason: typed(reason.trim()),
      createdAt: now,
    });
    return null;
  },
});

/** Staff take how everyone is off the report again. The answer stays, for its author and staff. */
export const hideOutcome = mutation({
  args: { reportId: v.id('reports'), reason: v.optional(v.string()) },
  handler: async (ctx, { reportId, reason }): Promise<null> => {
    const me = await requireCapability(ctx, 'content.moderate');
    const { accident } = await accidentReport(ctx, reportId);
    if (accident.outcomeShown !== true) throw new ConvexError('The report isn’t showing it');
    const { outcomeShown: _was, ...rest } = accident;
    const now = Date.now();
    await ctx.db.patch(reportId, { accident: rest, updatedAt: now });
    await writeAudit(ctx, {
      actorId: me._id,
      action: 'hide_accident_outcome',
      targetType: 'report',
      targetId: reportId,
      reason: reasonOr(reason, 'Stopped showing how everyone is'),
      createdAt: now,
    });
    return null;
  },
});
