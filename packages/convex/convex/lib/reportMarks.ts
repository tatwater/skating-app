/**
 * **The hazards a report's author marked** (D655): the ones filed with the report, and the ones they put on
 * the same lake the same day, apart from it. One read behind the open report, every card, a bounty's
 * candidate and a digest's line, so none of them can tell a reader something another doesn't.
 *
 * Bounded for a live query: one report's pins, and one person's on one lake from that day on.
 */

import {
  type HazardType,
  isPassageMarker,
  seenThatDay,
  type ThinIce,
  thinIceOf,
} from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { resolveSurvivor } from './bodies';
import { resolveHazardSurvivor } from './hazardMerge';
import { lakeClock } from './lakeTimeZone';
import { PINS_READ } from './reportPins';

/** One person's pins on one lake, read for one report. Far past what a skate has had. */
export const AUTHOR_PINS_READ = 40;
/** A pin is put up after it's seen. This much earlier, and it was seen the day before on any clock. */
const DAY_SLACK_MS = 26 * 3_600_000;

/** What's read once for every report on one lake. */
export interface MarksCache {
  lakes: Map<Id<'waterBodies'>, Doc<'waterBodies'> | null>;
  clocks: Map<Id<'waterBodies'>, string>;
}
export const marksCache = (): MarksCache => ({ lakes: new Map(), clocks: new Map() });

/** A pin its author put up, and the one the map draws for it now: itself, or the one it was folded into. */
interface Mark {
  pin: Doc<'hazards'>;
  live: Doc<'hazards'>;
}

const isUp = (pin: Doc<'hazards'> | null): pin is Doc<'hazards'> =>
  pin !== null && pin.moderationStatus === 'visible';

/** Every pin a report filed, whether or not it's still up. */
export async function filedPins(
  ctx: QueryCtx,
  report: Pick<Doc<'reports'>, '_id' | 'hazardIdsCreated'>,
): Promise<Doc<'hazards'>[]> {
  const pins = new Map<Id<'hazards'>, Doc<'hazards'>>();
  const mine = await ctx.db
    .query('hazards')
    .withIndex('by_origin_report', (q) => q.eq('originReportId', report._id))
    .take(PINS_READ);
  for (const pin of mine) pins.set(pin._id, pin);
  for (const id of report.hazardIdsCreated.slice(0, PINS_READ)) {
    const pin = pins.has(id) ? null : await ctx.db.get(id);
    if (pin !== null) pins.set(pin._id, pin);
  }
  return [...pins.values()];
}

/** These pins as a reader has them: none a moderator or its author took down, here or where it was folded. */
async function marksOf(ctx: QueryCtx, pins: readonly Doc<'hazards'>[]): Promise<Mark[]> {
  const marks: Mark[] = [];
  for (const pin of pins) {
    if (!isUp(pin)) continue;
    const live =
      pin.mergedIntoHazardId === undefined ? pin : await resolveHazardSurvivor(ctx, pin._id);
    if (isUp(live)) marks.push({ pin, live });
  }
  return marks;
}

/**
 * What the author marked on the report's lake the day of the skate, and the report didn't file: put up from
 * the ice, or with another report of theirs that day. Never one they unticked as they wrote it.
 */
async function alsoMarked(
  ctx: QueryCtx,
  report: Doc<'reports'>,
  filed: readonly Mark[],
  cache: MarksCache,
): Promise<Mark[]> {
  let lake = cache.lakes.get(report.waterBodyId);
  if (lake === undefined) {
    lake = await resolveSurvivor(ctx, report.waterBodyId);
    cache.lakes.set(report.waterBodyId, lake);
  }
  if (lake === null) return [];
  const lakeId = lake._id;
  const from = Math.min(report.skateStartTime ?? report.skateEndTime, report.skateEndTime);
  const theirs = await ctx.db
    .query('hazards')
    .withIndex('by_author_and_water_body', (q) =>
      q
        .eq('createdByUserId', report.authorId)
        .eq('waterBodyId', lakeId)
        .gte('_creationTime', from - DAY_SLACK_MS),
    )
    .take(AUTHOR_PINS_READ);
  const shown = new Set(filed.flatMap(({ pin, live }) => [pin._id, live._id]));
  const leftOut = new Set(report.hazardIdsLeftOut ?? []);
  const apart = (await marksOf(ctx, theirs)).filter(
    ({ pin, live }) =>
      !shown.has(pin._id) &&
      !shown.has(live._id) &&
      !leftOut.has(pin._id) &&
      !leftOut.has(live._id),
  );
  // The lake's clock is a read of its weather, so it's asked for only when there's a day to compare.
  if (apart.length === 0) return [];
  let clock = cache.clocks.get(lakeId);
  if (clock === undefined) {
    clock = await lakeClock(ctx, lake);
    cache.clocks.set(lakeId, clock);
  }
  const zone = clock;
  return apart.filter(({ pin }) => seenThatDay(pin.firstReportedAt, report, zone));
}

export interface ReportMarks {
  filed: Mark[];
  also: Mark[];
}

export async function reportMarks(
  ctx: QueryCtx,
  report: Doc<'reports'>,
  cache: MarksCache = marksCache(),
): Promise<ReportMarks> {
  const filed = await marksOf(ctx, await filedPins(ctx, report));
  return { filed, also: await alsoMarked(ctx, report, filed, cache) };
}

/** Did the author mark thin ice there that day? One since healed counts, as a thin reading would. */
export const thinIceMarkedIn = ({ filed, also }: ReportMarks): boolean =>
  [...filed, ...also].some(({ live }) => live.type === 'thin_ice');

/**
 * The hazards a row can name. Not a way across a ridge, which is no danger, nor one a sighting put up: the
 * row says that sighting in its own words already.
 */
function hazardTypesIn({ filed, also }: ReportMarks): HazardType[] {
  const named = new Map<Id<'hazards'>, HazardType>();
  for (const { pin, live } of [...filed, ...also]) {
    if (pin.fromSighting !== undefined || isPassageMarker(live.type)) continue;
    if (live.type !== 'thin_ice') named.set(live._id, live.type);
  }
  return [...named.values()];
}

/** The marks a report wears wherever it is one row among others. */
export interface RowMarks {
  /** It carries the thin-ice warning for a reading (D502). */
  thinIce?: ThinIce;
  /** Or for a mark of its author's on the map, which gives no figure (D655). */
  thinIceMarked?: true;
  /** Every other hazard its author marked there that day, one entry each (D657). */
  hazardTypes?: HazardType[];
  /** It says someone went through the ice (D503), and nothing of who, or how they are. */
  wentThrough?: true;
}

/** Every compact report row spreads this in, so a card, a bounty's candidate and a digest's line agree. */
export async function rowMarks(
  ctx: QueryCtx,
  report: Doc<'reports'>,
  cache?: MarksCache,
): Promise<RowMarks> {
  const marks = await reportMarks(ctx, report, cache);
  const thinIce = thinIceOf(report.iceThickness);
  const hazardTypes = hazardTypesIn(marks);
  return {
    ...(thinIce ? { thinIce } : {}),
    ...(thinIceMarkedIn(marks) ? { thinIceMarked: true as const } : {}),
    ...(hazardTypes.length > 0 ? { hazardTypes } : {}),
    ...(report.accident !== undefined ? { wentThrough: true as const } : {}),
  };
}
