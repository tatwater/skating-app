/**
 * **The mark on a pin that someone went through there** (D503, `hazards.wentThroughAt`), and whose word
 * it rests on. A pin dropped on the ice carries its own. Once it belongs to a report the mark is the
 * report's: it says when the report says, and shows only while the report is up with its section on it.
 *
 * It is worked out as a pin is read, never copied: a pin folded into another (D80) keeps its own mark, the
 * survivor shows the newest one among those folded into it, and an unmerge gives each back what it had.
 */

import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';

const DAY_MS = 24 * 3_600_000;
/** A report may be a week old and its accident a day before that; a pin's mark can be no older. */
const MARK_BEFORE_PIN_MS = 8 * DAY_MS;
/** Pins one report can have. More than the cap on what one report files, with room for folded ones. */
const PINS_READ = 100;
const MERGE_HOPS = 10;

/**
 * A mark's time as it is kept: never in the future, and none at all when it isn't a time or is older than
 * any report could be. The pin itself is always filed: a phone with a wrong clock still warns people.
 */
export function pinMarkAt(at: number | undefined, seenAt: number, now: number): number | undefined {
  if (at === undefined || !Number.isFinite(at) || at < seenAt - MARK_BEFORE_PIN_MS)
    return undefined;
  return Math.min(at, now);
}

/** A report's marked pins, those since folded into another included. */
async function markedPinsOf(ctx: QueryCtx, reportId: Id<'reports'>): Promise<Doc<'hazards'>[]> {
  const pins = await ctx.db
    .query('hazards')
    .withIndex('by_origin_report', (q) => q.eq('originReportId', reportId))
    .take(PINS_READ);
  return pins.filter((pin) => pin.wentThroughAt !== undefined);
}

/**
 * After a report with the section is written, or one just lost it (`happenedAt` absent): its marked pins
 * say when it says, and lose the mark with the section.
 */
export async function followAccident(
  ctx: MutationCtx,
  reportId: Id<'reports'>,
  happenedAt: number | undefined,
  now: number,
): Promise<void> {
  const at = happenedAt === undefined ? undefined : Math.min(happenedAt, now);
  for (const pin of await markedPinsOf(ctx, reportId)) {
    if (pin.wentThroughAt !== at) await ctx.db.patch(pin._id, { wentThroughAt: at });
  }
}

/**
 * A pin put on the map before it was attached may have been folded into another since: someone else's, which
 * the report can't take, or one of the author's own. The author's marked pin underneath still belongs to
 * the report, so it takes the report's time and the mark goes if the report does. Only one on the report's
 * own lake, as with any pin a report takes (`isBundleableHazard`).
 */
export async function claimFoldedMarks(
  ctx: MutationCtx,
  ids: readonly Id<'hazards'>[],
  report: Pick<Doc<'reports'>, '_id' | 'authorId' | 'waterBodyId'>,
): Promise<void> {
  for (const id of ids) {
    const sent = await ctx.db.get(id);
    if (sent === null) continue;
    const folded = await ctx.db
      .query('hazards')
      .withIndex('by_merged_into', (q) => q.eq('mergedIntoHazardId', id))
      .take(PINS_READ);
    for (const pin of [sent, ...folded]) {
      if (
        pin.createdByUserId === report.authorId &&
        pin.waterBodyId === report.waterBodyId &&
        pin.mergedIntoHazardId !== undefined &&
        pin.originReportId === undefined &&
        pin.wentThroughAt !== undefined
      )
        await ctx.db.patch(pin._id, { originReportId: report._id });
    }
  }
}

/** The mark a drawn pin shows. */
export interface PinMark {
  at: number;
  /** The report that tells it, when there is one. */
  reportId?: Id<'reports'>;
}

/**
 * The marks to show, by the pin that is drawn. `pins` is a lake's in-scope pins with the folded ones among
 * them, as every hazard read already holds; only a marked pin costs a read, its report's.
 */
export async function shownPinMarks(
  ctx: QueryCtx,
  pins: readonly Doc<'hazards'>[],
): Promise<Map<Id<'hazards'>, PinMark>> {
  const marks = new Map<Id<'hazards'>, PinMark>();
  const marked = pins.filter((pin) => pin.wentThroughAt !== undefined);
  if (marked.length === 0) return marks;
  const byId = new Map(pins.map((pin) => [pin._id, pin]));
  const reports = new Map<Id<'reports'>, Promise<boolean>>();
  const stands = (id: Id<'reports'>) => {
    const known = reports.get(id);
    if (known) return known;
    const read = ctx.db
      .get(id)
      .then((r) => r?.moderationStatus === 'visible' && r.accident !== undefined);
    reports.set(id, read);
    return read;
  };
  for (const pin of marked) {
    const { originReportId: reportId, wentThroughAt: at } = pin;
    if (at === undefined || (reportId !== undefined && !(await stands(reportId)))) continue;
    let drawn = pin._id;
    for (let hops = 0, next = pin.mergedIntoHazardId; next && hops < MERGE_HOPS; hops++) {
      drawn = next;
      next = (byId.get(next) ?? (await ctx.db.get(next)))?.mergedIntoHazardId;
    }
    const seen = marks.get(drawn);
    if (seen === undefined || at > seen.at) {
      marks.set(drawn, { at, ...(reportId !== undefined ? { reportId } : {}) });
    }
  }
  return marks;
}
