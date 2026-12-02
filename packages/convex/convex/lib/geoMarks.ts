/**
 * **Marking bodies by where a change happened** (D364) — the queue a boundary change or a body's
 * candidate change writes, and the pure rules that say which bodies it can reach. The walker that
 * drains the queue is `geoWalk.drainMarks`.
 *
 * ## Why
 *
 * Until D364 any admin-boundary load wrote one global mark (`geoInputMarks`), and every facts row
 * computed before it was behind: loading one state's towns recomputed all ~25,000 bodies. And a body
 * whose neighbor search is capped (more candidates than it tests) holds an answer that depends on
 * other bodies' rank — their prominence and `minVisibleZoom` — and on their names and listing, none of
 * which marked anything, so a corpus load that shifted scores left such rows silently wrong.
 *
 * ## The two kinds of mark
 *
 * Every change is written as **boxes**: a body is marked when its own box meets one. Two scopes:
 * `all` marks every body found there, `capped` only those whose stored answer is capped
 * (`neighborsCapped`). Boxes are padded at the write so the walker's test is the plain `bbox meets
 * box`:
 *
 * - **A town** changed (inserted, redrawn, renamed, a new full name, deleted): its old and new boxes
 *   padded by `REACH_PAD_DEG` — the places rule reads only towns whose box meets the body's box padded
 *   so (`bodyGeo.computePlaces`), so no other body can read it. Its name and state go to the walker as
 *   **namesakes**: every town of that name in that state is a body's input too (its kind, its county
 *   tell — `namesakesOf`), wherever it lies, so the walker reads them and marks around each. Its key
 *   goes to the walker as a **pin**: a moderator's pinned town is read by key, from any distance.
 * - **A county** changed: its boxes, padded wider (`COUNTY_SLACK_DEG`, for the simplification
 *   between a county's outline and its subdivisions'), since a body's county is its towns' — and the
 *   pins of every town in it, by key prefix.
 * - **A body's candidate inputs** changed (`candidateMarks`): what another body's neighbor search
 *   reads of it — its cell rows (which cells, at what `minVisibleZoom`), and its shape row's box,
 *   outline stamp and prominence. A search reads a body only through cell rows in the cells covering
 *   its own padded box, so only bodies whose padded box meets one of its cells can read it at all.
 *
 * A state's rows are read by no body's facts, so a state boundary marks nothing.
 */

import {
  type BBox,
  bboxIntersects,
  cellSizeDeg,
  type GridCell,
  REACH_PAD_DEG,
  TOUCH_METERS,
} from '@skating/core';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import type { BodyShape } from './bodyShapes';

type Box = { minLat: number; minLng: number; maxLat: number; maxLng: number };

/**
 * The marking rules a facts row was computed under (`bodyGeoFacts.marksV`). 1 is D364: a boundary
 * change marks the bodies near it, a candidate change the bodies that can read it. A row without it
 * was computed before, so its places may be owed a global mark from before D364 and, if capped, its
 * neighbors a ranking change no mark carried — the drift repair treats both as behind.
 */
export const MARKS_RULE = 1;

/**
 * **The marking rules of the neighbor search's own index** — what a facts row computed over
 * `waterBodyGeoCells` (once `lib/geoCells.ts`'s gate is set) stores as `marksV`. Its search reads no
 * score, standing or zoom, so a change of those marks nothing; a row computed under {@link MARKS_RULE}
 * read the map's cells, cut short and ranked by zoom, and once the gate is set the drift repair
 * treats it as behind (`bodyGeo.isBehind`).
 */
export const MARKS_RULE_GEO = 2;

/**
 * Extra degrees a county's box is padded by, beyond the places rule's own pad: a body's county is
 * its towns', and TIGER's subdivisions nest in their counties — but each outline is simplified on its
 * own (~5 m), so a town may poke a few meters past its county's box. 0.01° (~1 km) is far past that.
 */
export const COUNTY_SLACK_DEG = 0.01;

/** A box the walker marks around (`lib/geoMarkValidators.ts` `markBoxV`). */
export type MarkBox = Box & { skip?: Id<'waterBodies'> };

export type NamesakeKey = { state: string; name: string };

/** What one change asks the walker to mark. */
export interface GeoMarks {
  all: MarkBox[];
  capped: MarkBox[];
  namesakes: NamesakeKey[];
  pins: string[];
  pinCounties: string[];
}

export function emptyMarks(): GeoMarks {
  return { all: [], capped: [], namesakes: [], pins: [], pinCounties: [] };
}

/** Whether a set of marks asks for anything. */
export function hasMarks(m: GeoMarks): boolean {
  return (
    m.all.length + m.capped.length + m.namesakes.length + m.pins.length + m.pinCounties.length > 0
  );
}

/** A box padded by `d` degrees each way. */
function grow(b: Box, d: number): Box {
  return {
    minLat: b.minLat - d,
    minLng: b.minLng - d,
    maxLat: b.maxLat + d,
    maxLng: b.maxLng + d,
  };
}

/** A town's box as the places rule can reach it: a body is near it iff its box meets this. */
export function reachBox(b: Box): Box {
  return grow(b, REACH_PAD_DEG);
}

/** A county's box as its towns' bodies can reach it (see {@link COUNTY_SLACK_DEG}). */
export function countyBox(b: Box): Box {
  return grow(b, REACH_PAD_DEG + COUNTY_SLACK_DEG);
}

/** The ground a grid cell covers — closed, so a box on its edge meets it. */
export function cellRegion(c: GridCell): Box {
  const size = cellSizeDeg(c.z);
  return {
    minLng: c.x * size - 180,
    maxLng: (c.x + 1) * size - 180,
    minLat: c.y * size - 90,
    maxLat: (c.y + 1) * size - 90,
  };
}

/** The smallest box holding all of `boxes` (`null` for none). */
export function unionBox(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  return boxes.reduce((a, b) => ({
    minLat: Math.min(a.minLat, b.minLat),
    minLng: Math.min(a.minLng, b.minLng),
    maxLat: Math.max(a.maxLat, b.maxLat),
    maxLng: Math.max(a.maxLng, b.maxLng),
  }));
}

function area(b: Box): number {
  return Math.max(0, b.maxLat - b.minLat) * Math.max(0, b.maxLng - b.minLng);
}

const sameBox = (a: Box, b: Box) =>
  a.minLat === b.minLat && a.minLng === b.minLng && a.maxLat === b.maxLat && a.maxLng === b.maxLng;

/** Merge passes {@link coalesceBoxes} makes at most — each a sort and a sweep. */
const COALESCE_PASSES = 6;

/**
 * **Overlapping boxes merged**, so a walk reads a crowded place once rather than once a change: two
 * boxes that meet merge when their union is no bigger than 1.5 times their two areas together (a box
 * inside another always does). Each output box holds the inputs merged into it — nothing a box marks
 * is lost — and a merged box keeps a `skip` only when both halves skip the same body. A sweep over
 * boxes sorted by west edge, a few passes; boxes that never meet are left alone.
 */
export function coalesceBoxes(input: readonly MarkBox[]): MarkBox[] {
  let boxes = input.map((b) => ({ ...b }));
  for (let pass = 0; pass < COALESCE_PASSES; pass++) {
    boxes.sort((a, b) => a.minLng - b.minLng);
    const gone = new Set<number>();
    let merged = false;
    for (let i = 0; i < boxes.length; i++) {
      if (gone.has(i)) continue;
      const a = boxes[i] as MarkBox;
      for (let j = i + 1; j < boxes.length; j++) {
        const b = boxes[j] as MarkBox;
        if (b.minLng > a.maxLng) break;
        if (gone.has(j) || !bboxIntersects(a, b)) continue;
        const u = unionBox([a, b]) as Box;
        if (area(u) > 1.5 * (area(a) + area(b)) && !sameBox(u, a) && !sameBox(u, b)) continue;
        a.minLat = u.minLat;
        a.minLng = u.minLng;
        a.maxLat = u.maxLat;
        a.maxLng = u.maxLng;
        if (a.skip !== b.skip) delete a.skip;
        gone.add(j);
        merged = true;
      }
    }
    boxes = boxes.filter((_, i) => !gone.has(i));
    if (!merged) break;
  }
  return boxes;
}

// ── A body's candidate change (B) ────────────────────────────────────────────────────────────

/**
 * The most rows the neighbor search's cell scan takes from one cell: the tile's limit (twelve tested
 * and one to know there were more) plus its probe (`lib/cellScan`'s `take` is at most `limit + 1`). A
 * cell holding more truncates every tile that scans it, so every body reading it is capped.
 */
export const SCAN_CELL_TAKE = 14;

/**
 * A box padded as the neighbor search pads a body's own (`lib/bodyGeo`'s `paddedBox`: `TOUCH_METERS`,
 * longitude half again) — so a body's box meets `neighborPad(region)` exactly when its padded box
 * meets `region`. Said here rather than imported: the cell index calls this module, and `lib/bodyGeo`
 * imports the cell index (`geoMarks.test.ts` holds the two equal, and `SCAN_CELL_TAKE` to the scan).
 */
export function neighborPad(b: Box): Box {
  const d = TOUCH_METERS / 111_000;
  return {
    minLat: b.minLat - d,
    maxLat: b.maxLat + d,
    minLng: b.minLng - d * 1.5,
    maxLng: b.maxLng + d * 1.5,
  };
}

/** One side of a body's candidate change: its cell rows and its shape row (`null` for none). */
export interface CandidateSide {
  cells: readonly GridCell[];
  /** The cell rows' `minVisibleZoom` (every row carries the body's); `null` with no rows. */
  minVisibleZoom: number | null;
  shape: BodyShape | null;
}

const cellKey = (c: GridCell) => `${c.z}/${c.x}/${c.y}`;

/**
 * **Which bodies a body's candidate change can reach** (D364) — the boxes to mark for a change from
 * `before` to `after` of what other bodies' neighbor searches read of it. `self` is whether the body
 * itself is owed a recompute (it came back to the listed corpus: a mark made while no cell index
 * reached it can't have found it). Pure; `syncWaterBodyCells` computes both sides and writes the
 * boxes; `inserted` cells that tip a cell over the scan's take are added there (it counts them).
 *
 * The rules, and why each is enough:
 * - **Listed** — it enters every search whose padded box meets its box (`all` around its box), and
 *   every capped search reading its cells may rank differently (`capped` around its cells).
 * - **Unlisted** — it leaves those searches: an uncapped one changes only if it stored the body, and
 *   the shape writer marks its holders; a capped one may rank differently (`capped` around its cells).
 *   A cell losing a row truncates no scan that wasn't truncated.
 * - **Its outline** (stamp or box) — whether it touches a body is new for every search that tests it,
 *   and a search tests only bodies whose box meets its padded box (`all` around both boxes). The
 *   body's own recompute marks the bodies whose relation it sees move (`bodyGeo.store`), but a capped
 *   search of its own may never see one that tests it, and an unlisted body is seen by none.
 * - **Its prominence** — the order a capped search tests its candidates in, among those whose box
 *   meets its padded box (`capped` around its box). An uncapped search tests them all.
 * - **Its cells or their `minVisibleZoom`** — which rows a crowded cell gives up and the order
 *   candidates are hydrated in: only a capped search is cut short by either (`capped` around every
 *   cell, old and new). An uncapped search read every row of every cell, in any order.
 * - **Its name** — stored only by the bodies holding it as a neighbor: `syncWaterBodyShape` marks its
 *   holders (`bodyGeoLinks`), not here.
 */
export function candidateMarks(
  waterBodyId: Id<'waterBodies'>,
  before: CandidateSide,
  after: CandidateSide,
): { all: MarkBox[]; capped: MarkBox[]; self: boolean } {
  const listedBefore = before.cells.length > 0;
  const listedAfter = after.cells.length > 0;
  const all: Box[] = [];
  const capped: Box[] = [];
  let self = false;
  const regionsBefore = before.cells.map(cellRegion);
  const regionsAfter = after.cells.map(cellRegion);
  if (listedBefore !== listedAfter) {
    if (listedAfter) {
      self = true;
      all.push(after.shape?.bbox ?? (unionBox(regionsAfter) as Box));
      capped.push(...regionsAfter);
    } else {
      // Gone from the candidates: an uncapped search changes only if it held the body as a neighbor
      // — the shape writer marks its holders as it removes the row — and a capped one is marked
      // around its cells. With no row to remove (before the backfill), every search around its cells.
      if (before.shape === null) all.push(unionBox(regionsBefore) as Box);
      capped.push(...regionsBefore);
    }
  } else if (listedBefore) {
    const was = new Set(before.cells.map(cellKey));
    const is = new Set(after.cells.map(cellKey));
    const moved =
      before.cells.some((c) => !is.has(cellKey(c))) ||
      after.cells.some((c) => !was.has(cellKey(c)));
    if (before.shape !== null && after.shape !== null) {
      const outline =
        before.shape.stamp !== after.shape.stamp || !sameBox(before.shape.bbox, after.shape.bbox);
      if (outline) all.push(before.shape.bbox, after.shape.bbox);
      else if (before.shape.prominence !== after.shape.prominence) capped.push(after.shape.bbox);
    } else if (before.shape === null && after.shape !== null) {
      // No row before (before the backfill): searches read the body whole, so what they read of its
      // outline and prominence then is unknown here — every search around where it was (its old
      // cells hold its old box) and where it is, as the unlisting above does.
      all.push(unionBox(regionsBefore) as Box, after.shape.bbox);
    }
    if (moved || before.minVisibleZoom !== after.minVisibleZoom) {
      capped.push(...regionsBefore, ...regionsAfter);
    }
  }
  const out = (boxes: Box[]): MarkBox[] =>
    boxes.map((b) => ({ ...neighborPad(b), skip: waterBodyId }));
  return { all: out(all), capped: out(capped), self };
}

/**
 * **Which bodies a body's shape change can reach** (the neighbor index's rules, after D364's) — the
 * boxes to mark for a change from `before` to `after` of its shape row (`null` for none: unlisted, or
 * not yet listed), and whether the body itself is owed a recompute (it came back to the listed
 * corpus). Pure; the shape writer (`syncWaterBodyShapeDiff`) computes both sides and queues the boxes.
 * Nothing about a body's score, standing or zoom is an input, so a change of only those marks no one.
 *
 * A seam: it asks for nothing yet. The marks' territory fills it (listed: every search around its box
 * and itself; unlisted: every search around its old box; outline or box moved: around both boxes; a
 * rename: its holders, which the shape writer already marks).
 */
export function shapeMarks(
  _waterBodyId: Id<'waterBodies'>,
  _before: BodyShape | null,
  _after: BodyShape | null,
): { all: MarkBox[]; self: boolean } {
  return { all: [], self: false };
}

// ── The queue's writer ───────────────────────────────────────────────────────────────────────

/**
 * Entries one queued row holds at most; a bigger change is split over several rows. Small enough that
 * a fold's hundred rows read a few megabytes at most (an entry is under 100 bytes).
 */
export const QUEUE_ROW_ENTRIES = 400;

/** Transactions that already scheduled the walker — one scheduled run a transaction, however many marks. */
const scheduledIn = new WeakSet<object>();

/**
 * **Queue marks for the walker** (`geoWalk.drainMarks`), and start it. An insert and never a read, so
 * parallel writers never contend on the queue; the walker is scheduled once a transaction (an import
 * batch of a thousand changed bodies schedules one run, which finds a run already holding the queue
 * and stops). Nothing is written for marks that ask for nothing.
 */
export async function enqueueGeoMarks(
  ctx: MutationCtx,
  marks: GeoMarks,
  now: number = Date.now(),
): Promise<void> {
  if (!hasMarks(marks)) return;
  const lists = {
    all: marks.all,
    capped: marks.capped,
    namesakes: dedupe(marks.namesakes, (n) => JSON.stringify([n.state, n.name])),
    pins: [...new Set(marks.pins)],
    pinCounties: [...new Set(marks.pinCounties)],
  };
  // Split so no row passes the bound — each list sliced in turn.
  let row = emptyMarks();
  let size = 0;
  const flush = async () => {
    if (size === 0) return;
    await ctx.db.insert('bodyGeoMarkQueue', { stage: 'queued', at: now, ...row });
    row = emptyMarks();
    size = 0;
  };
  for (const key of ['all', 'capped', 'namesakes', 'pins', 'pinCounties'] as const) {
    for (const item of lists[key] as unknown[]) {
      (row[key] as unknown[]).push(item);
      if (++size >= QUEUE_ROW_ENTRIES) await flush();
    }
  }
  await flush();
  if (!scheduledIn.has(ctx)) {
    scheduledIn.add(ctx);
    await ctx.scheduler.runAfter(0, internal.geoWalk.drainMarks, {});
  }
}

function dedupe<T>(items: readonly T[], key: (t: T) => string): T[] {
  const seen = new Map<string, T>();
  for (const item of items) if (!seen.has(key(item))) seen.set(key(item), item);
  return [...seen.values()];
}

// ── A boundary change (A) ────────────────────────────────────────────────────────────────────

type AreaSide = Pick<Doc<'adminAreas'>, 'externalId' | 'name' | 'level' | 'state' | 'bbox'>;

/**
 * **What a boundary change asks the walker to mark** (D364) — added to `marks` for a boundary going
 * from `before` to `after` (`null` for none: an insert, a delete). Both sides count: a town redrawn is
 * missed where it was and found where it is. A state's row feeds no body's facts, so it adds nothing.
 */
export function addAreaChange(
  marks: GeoMarks,
  before: AreaSide | null,
  after: AreaSide | null,
): void {
  for (const side of [before, after]) {
    if (side === null) continue;
    if (side.level === 'town') {
      marks.all.push(reachBox(side.bbox));
      marks.namesakes.push({ state: side.state, name: side.name });
      marks.pins.push(side.externalId);
    } else if (side.level === 'county') {
      marks.all.push(countyBox(side.bbox));
      marks.pinCounties.push(side.externalId);
    }
  }
}

// ── The pinned towns' index ──────────────────────────────────────────────────────────────────

/** The most pinned keys one body carries (`MAX_MODERATOR_TOWNS`), with room. */
const PINS_PER_BODY = 16;

/**
 * **Make a body's pinned-town index say `keys`** (D364) — the keys its facts' pinned half was built
 * from (each pinned town's, and each missing one's), so a boundary change can find the bodies pinning it by
 * key, from any distance. Called wherever that half is written (`bodyGeo.store`, `refreshPinnedFacts`)
 * and by the backfill; `[]` when the facts row goes.
 */
export async function syncGeoPins(
  ctx: MutationCtx,
  waterBodyId: Id<'waterBodies'>,
  keys: readonly string[],
): Promise<{ inserted: number; deleted: number }> {
  const rows = await ctx.db
    .query('bodyGeoPins')
    .withIndex('by_body', (q) => q.eq('waterBodyId', waterBodyId))
    .take(PINS_PER_BODY);
  const want = new Set(keys);
  let deleted = 0;
  let inserted = 0;
  for (const row of rows) {
    if (want.has(row.key)) want.delete(row.key);
    else {
      await ctx.db.delete(row._id);
      deleted++;
    }
  }
  for (const key of want) {
    await ctx.db.insert('bodyGeoPins', { waterBodyId, key });
    inserted++;
  }
  return { inserted, deleted };
}

/** The keys a facts row's pinned half was built from. */
export function pinnedKeysOf(
  row: Pick<Doc<'bodyGeoFacts'>, 'pinnedTowns' | 'pinnedMissing'> | null,
): string[] {
  if (row === null) return [];
  return [...new Set([...(row.pinnedTowns ?? []).map((p) => p.key), ...(row.pinnedMissing ?? [])])];
}

export type { BBox };
