/**
 * **The hazards a report's author marked** (D655): the ones filed with the report, and the ones they put on
 * the same lake the same day, apart from it. One read behind the open report, every card, a bounty's
 * candidate and a digest's line, so none of them can tell a reader something another doesn't.
 *
 * Bounded for a live query: one report's pins, and one person's on one lake from that day on, all of a
 * query's reports within one {@link MarksBudget}. A pin drawn wide is stored with the whole shore it covers,
 * up to 1 MiB of it, so counting rows alone wouldn't hold a page of cards under Convex's read limit. What
 * isn't read is said to be unread (`cut`), never taken for none (D3).
 */

import {
  type HazardType,
  isAnswerPin,
  isPassageMarker,
  seenThatDay,
  sightingKey,
  sightingsOf,
  type ThinIce,
  thinIceOf,
} from '@skating/core';
import { getDocumentSize } from 'convex/values';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { resolveSurvivor } from './bodies';
import { resolveHazardSurvivor } from './hazardMerge';
import { lakeClock } from './lakeTimeZone';
import { DOC_MAX } from './readBudget';
import { PINS_READ } from './reportPins';

/** One person's pins on one lake, read for one report. Far past what a skate has had. */
export const AUTHOR_PINS_READ = 40;
/** A pin is put up after it's seen. This much earlier, and it was seen the day before on any clock. */
const DAY_SLACK_MS = 26 * 3_600_000;
const DAY_MS = 24 * 3_600_000;

/**
 * What one query may weigh in pins. An ordinary pin is under 1 KiB and a long shore's a few, so a page of
 * cards comes nowhere near it. It's the second a query may run that sets it, before the 16 MiB it may read:
 * on a busy local backend 4 MiB of outlines took half of one.
 */
export const MARKS_BYTES = 2 * DOC_MAX;
const MARKS_ROWS = 8_000;
/**
 * One author's share of that, on a page of many people's reports. Without it, somebody who draws a few
 * enormous hazards spends the page's room, and the thin ice others marked goes unsaid on their cards.
 */
const AUTHOR_SHARE = 1 / 4;

export interface MarksBudget {
  bytes: number;
  rows: number;
  /** What this is a share of, and is charged with it. */
  within?: MarksBudget;
}
export const isSpent = ({ bytes, rows, within }: MarksBudget): boolean =>
  bytes <= 0 || rows <= 0 || (within !== undefined && isSpent(within));
export function charge(budget: MarksBudget, row: Doc<'hazards'> | null): void {
  const weight = row === null ? 0 : getDocumentSize(row);
  for (let b: MarksBudget | undefined = budget; b !== undefined; b = b.within) {
    b.rows--;
    b.bytes -= weight;
  }
}

/** One row at a time, so a read stops by what it weighs. `more`: there are rows it didn't get to. */
export async function pinsWithin(
  pins: AsyncIterable<Doc<'hazards'>>,
  most: number,
  budget: MarksBudget,
): Promise<{ pins: Doc<'hazards'>[]; more: boolean }> {
  const read: Doc<'hazards'>[] = [];
  if (isSpent(budget)) return { pins: read, more: true };
  for await (const pin of pins) {
    charge(budget, pin);
    if (read.length === most) return { pins: read, more: true };
    read.push(pin);
    if (isSpent(budget)) return { pins: read, more: true };
  }
  return { pins: read, more: false };
}

/** What's read once for every report on one lake, and what all of them together may weigh. */
export interface MarksCache {
  /** Put a lake here when the caller has it: an outline can be as heavy as everything else on the page. */
  lakes: Map<Id<'waterBodies'>, Doc<'waterBodies'> | null>;
  clocks: Map<Id<'waterBodies'>, string>;
  budget: MarksBudget;
  /** What each author may take of it: all of it, where the query is about one report. */
  perAuthor: { bytes: number; rows: number };
  authors: Map<Id<'profiles'>, MarksBudget>;
}
const cacheOf = (bytes: number, authorShare: number): MarksCache => ({
  lakes: new Map(),
  clocks: new Map(),
  budget: { bytes, rows: MARKS_ROWS },
  perAuthor: { bytes: bytes * authorShare, rows: MARKS_ROWS * authorShare },
  authors: new Map(),
});
/** For a page of reports. */
export const marksCache = (): MarksCache => cacheOf(MARKS_BYTES, AUTHOR_SHARE);
/** For one report's own page. */
export const oneReportCache = (bytes: number): MarksCache => cacheOf(bytes, 1);

/** What's left for this author's pins. */
function authorBudget(cache: MarksCache, authorId: Id<'profiles'>): MarksBudget {
  let budget = cache.authors.get(authorId);
  if (budget === undefined) {
    budget = { ...cache.perAuthor, within: cache.budget };
    cache.authors.set(authorId, budget);
  }
  return budget;
}

/** A pin its author put up, and the one the map draws for it now: itself, or the one it was folded into. */
interface Mark {
  pin: Doc<'hazards'>;
  live: Doc<'hazards'>;
}

const isUp = (pin: Doc<'hazards'> | null): pin is Doc<'hazards'> =>
  pin !== null && pin.moderationStatus === 'visible';

interface PinsRead {
  pins: Doc<'hazards'>[];
  /** Some weren't read. */
  cut: boolean;
}

/** Every pin a report filed, whether or not it's still up. */
export async function filedPins(
  ctx: QueryCtx,
  report: Pick<Doc<'reports'>, '_id' | 'hazardIdsCreated'>,
  budget: MarksBudget,
): Promise<PinsRead> {
  const pins = new Map<Id<'hazards'>, Doc<'hazards'>>();
  const mine = await pinsWithin(
    ctx.db
      .query('hazards')
      .withIndex('by_origin_report', (q) => q.eq('originReportId', report._id)),
    PINS_READ,
    budget,
  );
  for (const pin of mine.pins) pins.set(pin._id, pin);
  let cut = mine.more;
  for (const id of report.hazardIdsCreated.slice(0, PINS_READ)) {
    if (pins.has(id)) continue;
    if (isSpent(budget)) {
      cut = true;
      break;
    }
    const pin = await ctx.db.get(id);
    charge(budget, pin);
    if (pin !== null) pins.set(pin._id, pin);
  }
  return { pins: [...pins.values()], cut };
}

/** These pins as a reader has them: none a moderator or its author took down, here or where it was folded. */
async function marksOf(
  ctx: QueryCtx,
  pins: readonly Doc<'hazards'>[],
  budget: MarksBudget,
): Promise<{ marks: Mark[]; cut: boolean }> {
  const marks: Mark[] = [];
  let cut = false;
  for (const pin of pins) {
    if (!isUp(pin)) continue;
    let live: Doc<'hazards'> | null = pin;
    if (pin.mergedIntoHazardId !== undefined) {
      if (isSpent(budget)) {
        cut = true;
        continue;
      }
      live = await resolveHazardSurvivor(ctx, pin._id);
      // The pin again, and what it was folded into.
      charge(budget, pin);
      charge(budget, live);
    }
    if (isUp(live)) marks.push({ pin, live });
  }
  return { marks, cut };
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
  budget: MarksBudget,
): Promise<{ marks: Mark[]; cut: boolean }> {
  let lake = cache.lakes.get(report.waterBodyId);
  if (lake === undefined) {
    lake = await resolveSurvivor(ctx, report.waterBodyId);
    cache.lakes.set(report.waterBodyId, lake);
  }
  if (lake === null) return { marks: [], cut: false };
  const lakeId = lake._id;
  const from = Math.min(report.skateStartTime ?? report.skateEndTime, report.skateEndTime);
  const theirs = await pinsWithin(
    ctx.db.query('hazards').withIndex('by_author_and_water_body', (q) =>
      q
        .eq('createdByUserId', report.authorId)
        .eq('waterBodyId', lakeId)
        .gte('_creationTime', from - DAY_SLACK_MS),
    ),
    AUTHOR_PINS_READ,
    budget,
  );
  const up = await marksOf(ctx, theirs.pins, budget);
  // They come in the order they were put up. Read to a day past the skate, and what's left was nearly all
  // seen later: somebody who marks forty more that winter doesn't make this report's short.
  const upTo = theirs.pins.at(-1)?._creationTime ?? 0;
  const cut = up.cut || (theirs.more && upTo < report.skateEndTime + DAY_MS);
  const shown = new Set(filed.flatMap(({ pin, live }) => [pin._id, live._id]));
  const leftOut = new Set(report.hazardIdsLeftOut ?? []);
  const apart = up.marks.filter(
    ({ pin, live }) =>
      !shown.has(pin._id) &&
      !shown.has(live._id) &&
      !leftOut.has(pin._id) &&
      !leftOut.has(live._id),
  );
  // The lake's clock is a read of its weather, so it's asked for only when there's a day to compare.
  if (apart.length === 0) return { marks: [], cut };
  let clock = cache.clocks.get(lakeId);
  if (clock === undefined) {
    clock = await lakeClock(ctx, lake);
    cache.clocks.set(lakeId, clock);
  }
  const zone = clock;
  return { marks: apart.filter(({ pin }) => seenThatDay(pin.firstReportedAt, report, zone)), cut };
}

export interface ReportMarks {
  filed: Mark[];
  also: Mark[];
  /** There may be more: not every pin could be read. */
  cut: boolean;
}

export async function reportMarks(
  ctx: QueryCtx,
  report: Doc<'reports'>,
  cache: MarksCache,
): Promise<ReportMarks> {
  const budget = authorBudget(cache, report.authorId);
  const pins = await filedPins(ctx, report, budget);
  const filed = await marksOf(ctx, pins.pins, budget);
  const also = await alsoMarked(ctx, report, filed.marks, cache, budget);
  return { filed: filed.marks, also: also.marks, cut: pins.cut || filed.cut || also.cut };
}

/** Did the author mark thin ice there that day? One since healed counts, as a thin reading would. */
export const thinIceMarkedIn = ({ filed, also }: Omit<ReportMarks, 'cut'>): boolean =>
  [...filed, ...also].some(({ live }) => live.type === 'thin_ice');

/**
 * The hazards a row can name. Not a way across a ridge, which is no danger, nor one this report's own answer
 * put up: the row says that answer in its own words already. One that an answer in another report of theirs
 * put up is said nowhere on this row, so it's named.
 */
function hazardTypesIn(report: Doc<'reports'>, { filed, also }: ReportMarks): HazardType[] {
  const answers = new Set(sightingsOf(report).map(sightingKey));
  // One from before a pin kept its answer went up with the report that gave it.
  const own = new Set(filed.map(({ pin }) => pin._id));
  const saidOnRow = (pin: Doc<'hazards'>) =>
    pin.fromSighting === undefined
      ? own.has(pin._id) && isAnswerPin(pin)
      : answers.has(pin.fromSighting);
  const named = new Map<Id<'hazards'>, HazardType>();
  for (const { pin, live } of [...filed, ...also]) {
    if (saidOnRow(pin) || isPassageMarker(live.type) || live.type === 'thin_ice') continue;
    named.set(live._id, live.type);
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
  /** Not all of them could be read: the row says there may be more. */
  hazardsUnread?: true;
  /** It says someone went through the ice (D503), and nothing of who, or how they are. */
  wentThrough?: true;
}

/** Every compact report row spreads this in, so a card, a bounty's candidate and a digest's line agree. */
export async function rowMarks(
  ctx: QueryCtx,
  report: Doc<'reports'>,
  cache: MarksCache,
): Promise<RowMarks> {
  const marks = await reportMarks(ctx, report, cache);
  const thinIce = thinIceOf(report.iceThickness);
  const hazardTypes = hazardTypesIn(report, marks);
  return {
    ...(thinIce ? { thinIce } : {}),
    ...(thinIceMarkedIn(marks) ? { thinIceMarked: true as const } : {}),
    ...(hazardTypes.length > 0 ? { hazardTypes } : {}),
    ...(marks.cut ? { hazardsUnread: true as const } : {}),
    ...(report.accident !== undefined ? { wentThrough: true as const } : {}),
  };
}
