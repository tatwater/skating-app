/**
 * **The mark on a pin that someone went through there** (D503, `hazards.wentThroughAt`), and whose word
 * it rests on. A pin dropped on the ice carries its own. Once it belongs to a report the mark is the
 * report's: it says when the report says, and shows only while the report is up with its section on it.
 *
 * It is worked out as a pin is read, never copied: a pin folded into another (D80) keeps its own mark, the
 * survivor shows the newest one among those folded into it, and an unmerge gives each back what it had.
 * What a report writes onto its pins, this mark among it, is `lib/reportPins`.
 */

import { MERGE_CHAIN_MAX_HOPS } from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';

const DAY_MS = 24 * 3_600_000;
/** A report may be a week old and its accident a day before that; a pin's mark can be no older. */
const MARK_BEFORE_PIN_MS = 8 * DAY_MS;

/**
 * A mark's time as it is kept: never in the future, and none at all when it isn't a time or is older than
 * any report could be. The pin itself is always filed: a phone with a wrong clock still warns people.
 */
export function pinMarkAt(at: number | undefined, seenAt: number, now: number): number | undefined {
  if (at === undefined || !Number.isFinite(at) || at < seenAt - MARK_BEFORE_PIN_MS)
    return undefined;
  return Math.min(at, now);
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
    for (let hops = 0, next = pin.mergedIntoHazardId; next && hops < MERGE_CHAIN_MAX_HOPS; hops++) {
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
