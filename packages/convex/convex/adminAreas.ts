/**
 * Administrative-boundary functions (Phase 05) — the point→place resolver behind the newsfeed's
 * location label and the idempotent OSM boundary importer that feeds it.
 *
 * A report's `point` (put-in pin / GPS start) resolves against these polygons to
 * `{ town?, county?, state? }`, stamped onto `reports.place` at create so the feed reads the label
 * directly (no per-read geocode; works for an offline flush because the mutation runs at flush).
 * Reuses the shared `@skating/core` `bboxIntersects` / `pointInPolygon` primitives — no external
 * geocoder. Reused by GPS ingest (Phase 08) + hazards (Phase 09a).
 */

import { allLevels, bboxIntersects, cellForPoint, pointInPolygon } from '@skating/core';
import { v } from 'convex/values';
import type { MultiPolygon, Polygon } from 'geojson';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
  query,
} from './_generated/server';
import { simplifiedRing } from './lib/bodyGeo';
import { ADMIN_AREA_LADDER, syncAdminAreaCells } from './lib/cellIndex';
import { ADMIN_AREA_LEVELS } from './lib/enums';
import { addAreaChange, emptyMarks, enqueueGeoMarks } from './lib/geoMarks';
import { noteAdminAreasChanged } from './lib/geoStale';
import type { ReadBudget } from './lib/readBudget';
import { bbox, geoJson, latLng, literals } from './lib/validators';

/** An admin-boundary row as the offline `scripts/admin-areas` pipeline prepares it. */
const adminArea = v.object({
  externalId: v.string(), // OSM relation id — the idempotent upsert key
  name: v.string(), // this row's own name ("Burlington" / "Chittenden County")
  /** TIGER's `NAMELSAD` ("Plattsburgh city") — optional, so an artifact made before it still loads. */
  fullName: v.optional(v.string()),
  level: literals(ADMIN_AREA_LEVELS),
  state: v.string(), // 2-letter code, denormalized onto the label
  polygon: geoJson,
  bbox,
  centroid: latLng,
});

/**
 * Internal, never client-callable: idempotently upsert a batch of admin boundaries (Phase 05). Load
 * via `pnpm exec convex run` from `scripts/admin-areas` (chunk batches for the mutation read/size
 * limits, like the water ETL). Keyed on `by_external_id` — re-running on unchanged data is a no-op.
 */
export const importCanonical = internalMutation({
  args: { areas: v.array(adminArea) },
  handler: async (ctx, { areas }) => {
    let inserted = 0;
    let updated = 0;
    // Whether anything a body's places are read from moved — a re-run on unchanged data must not
    // send every body's facts back for a recompute (B01-3b).
    let placesMoved = false;
    // The bodies each changed boundary can reach, marked by place (D364).
    const marks = emptyMarks();
    for (const item of areas) {
      const existing = await ctx.db
        .query('adminAreas')
        .withIndex('by_external_id', (q) => q.eq('externalId', item.externalId))
        .unique();

      let id: Id<'adminAreas'>;
      if (existing) {
        const moved = areaPlacesMoved(existing, item);
        if (moved) placesMoved = true;
        // A full name gained or changed gives a town its kind, and its namesakes theirs (B01-3l): since
        // D364 it marks the bodies it reaches, as a move does (by place — cheap where a global mark
        // was not). One a load omits is kept, not erased, so an omitted one moves nothing.
        const fullNameMoved = item.fullName !== undefined && item.fullName !== existing.fullName;
        if (moved || fullNameMoved) addAreaChange(marks, existing, item);
        await ctx.db.patch(existing._id, {
          name: item.name,
          ...(item.fullName !== undefined ? { fullName: item.fullName } : {}),
          level: item.level,
          state: item.state,
          polygon: item.polygon,
          bbox: item.bbox,
          centroid: item.centroid,
          representativePoint: item.centroid,
        });
        id = existing._id;
        updated++;
      } else {
        id = await ctx.db.insert('adminAreas', {
          externalId: item.externalId,
          name: item.name,
          ...(item.fullName !== undefined ? { fullName: item.fullName } : {}),
          level: item.level,
          state: item.state,
          polygon: item.polygon,
          bbox: item.bbox,
          centroid: item.centroid,
          representativePoint: item.centroid,
          createdAt: Date.now(),
        });
        inserted++;
        addAreaChange(marks, null, item);
      }
      // Re-cell the boundary in one place for both paths (A01). The sync diffs desired cells against
      // stored ones, so a re-import moves a redrawn boundary rather than stacking duplicate rows.
      await syncAdminAreaCells(ctx, id, { bbox: item.bbox, level: item.level });
      // Its drawn outline, simplified at the write (B01-3c, the Names map's town lines).
      await writeAreaOutline(ctx, id, item.polygon);
    }
    // The places layer moved. The bodies it reaches are marked by place (D364); the global mark stays
    // the bar for what no cell index reaches (`noteAdminAreasChanged`).
    if (inserted > 0 || placesMoved) await noteAdminAreasChanged(ctx);
    await enqueueGeoMarks(ctx, marks);
    return { inserted, updated };
  },
});

/** Points a stored boundary outline keeps — enough to draw a town line at a body's scale. */
export const AREA_OUTLINE_POINTS = 96;

/** Write (or rewrite) a boundary's simplified outline beside it. */
async function writeAreaOutline(ctx: MutationCtx, adminAreaId: Id<'adminAreas'>, polygon: unknown) {
  const ring = simplifiedRing(polygon as Polygon | MultiPolygon, AREA_OUTLINE_POINTS);
  const existing = await ctx.db
    .query('adminAreaOutlines')
    .withIndex('by_area', (q) => q.eq('adminAreaId', adminAreaId))
    .first();
  if (existing === null) await ctx.db.insert('adminAreaOutlines', { adminAreaId, ring });
  else if (JSON.stringify(existing.ring) !== JSON.stringify(ring)) {
    await ctx.db.patch(existing._id, { ring });
  }
}

/** A boundary's outline goes with it. */
async function deleteAreaOutline(ctx: MutationCtx, adminAreaId: Id<'adminAreas'>) {
  const existing = await ctx.db
    .query('adminAreaOutlines')
    .withIndex('by_area', (q) => q.eq('adminAreaId', adminAreaId))
    .first();
  if (existing !== null) await ctx.db.delete(existing._id);
}

/** Boundaries one outline backfill page reads at most — each is its polygon, so few. */
const OUTLINE_PAGE = 25;
/**
 * The page's read by weight: the read itself stops here, so a page of state and county polygons (each
 * up to a whole document) ends early rather than reading past the transaction's limit.
 */
const OUTLINE_PAGE_BYTES = 8 * 1024 * 1024;

/**
 * **Write the outlines of the boundaries imported before they had one** (B01-3c), a page at a time
 * from `cursor`, chaining to the end. Idempotent (an unchanged outline writes nothing). The page is
 * bounded by weight as well as count (`maximumBytesRead`), so a run of heavy boundaries makes a
 * shorter page and the chain goes on from where it stopped — nothing is read twice.
 */
export const backfillOutlines = internalMutation({
  args: { cursor: v.optional(v.string()), pageSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, pageSize }) => {
    const size =
      pageSize !== undefined && Number.isFinite(pageSize)
        ? Math.min(OUTLINE_PAGE, Math.max(1, Math.floor(pageSize)))
        : OUTLINE_PAGE;
    const page = await ctx.db.query('adminAreas').paginate({
      cursor: cursor ?? null,
      numItems: size,
      maximumBytesRead: OUTLINE_PAGE_BYTES,
    });
    let written = 0;
    for (const area of page.page) {
      await writeAreaOutline(ctx, area._id, area.polygon);
      written++;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.adminAreas.backfillOutlines, {
        cursor: page.continueCursor,
      });
    }
    return { written, isDone: page.isDone };
  },
});

/** Whether a re-imported boundary differs in anything a body's places are computed from (`bodyGeo`). */
function areaPlacesMoved(
  existing: Pick<Doc<'adminAreas'>, 'name' | 'level' | 'state' | 'bbox' | 'polygon'>,
  item: Pick<Doc<'adminAreas'>, 'name' | 'level' | 'state' | 'bbox' | 'polygon'>,
): boolean {
  if (existing.name !== item.name || existing.level !== item.level) return true;
  if (existing.state !== item.state) return true;
  const a = existing.bbox;
  const b = item.bbox;
  if (a.minLat !== b.minLat || a.minLng !== b.minLng) return true;
  if (a.maxLat !== b.maxLat || a.maxLng !== b.maxLng) return true;
  if (existing.polygon.type !== item.polygon.type) return true;
  return JSON.stringify(existing.polygon.coordinates) !== JSON.stringify(item.polygon.coordinates);
}

/** A degenerate (zero-area) bbox at a point — lets `bboxIntersects` do a cheap point-in-bbox test. */
function pointBBox(point: { lat: number; lng: number }) {
  return { minLat: point.lat, maxLat: point.lat, minLng: point.lng, maxLng: point.lng };
}

/** True when `point` is inside an admin area's boundary (cheap bbox prefilter → Turf refine). */
function pointInArea(point: { lat: number; lng: number }, area: Doc<'adminAreas'>): boolean {
  if (!bboxIntersects(area.bbox, pointBBox(point))) return false;
  return pointInPolygon(point, area.polygon as unknown as Polygon | MultiPolygon);
}

/** Candidate rows one cell may contribute. Boundaries of a level tile the map without overlapping,
 *  so a cell realistically holds a handful; this is the never-silent backstop (D5), not a bound. */
const AREA_CELL_CAP = 64;

/**
 * Find the boundary of `level` containing `point` (A01). One cell lookup per ladder rung, then a
 * `pointInPolygon` refine — a point sits inside exactly one area per level, so the first hit wins.
 *
 * **This replaced two different broken things.** Towns used to come from a ±0.2° *centroid*
 * rectangle, sized on the stated premise that "our towns run well under 0.4° across" — which the
 * Phase-02b corpus falsified the moment the Adirondacks loaded, and whose failure mode was silent
 * (its own comment: a town bigger than the margin "degrades to a county+state label"). Counties and
 * states, meanwhile, couldn't use that trick at all — a state centroid sits degrees from most
 * interior points — so they scanned **every** row of their level and grew with each state imported.
 * Indexing by bbox coverage makes size irrelevant to both: containment is exact at any scale.
 */
async function findContainingArea(
  ctx: QueryCtx,
  level: 'town' | 'county' | 'state',
  point: { lat: number; lng: number },
): Promise<Doc<'adminAreas'> | null> {
  // Unbudgeted, every read is made: never `undefined`.
  return (await containingAreaWith(ctx, level, point, UNBOUNDED)) ?? null;
}

/**
 * How {@link containingAreaWith} makes its two reads: a cell's rows and a boundary. Either may answer
 * `undefined` — not read, because the caller's budget can't afford it — and the lookup stops there.
 */
type AreaReads = {
  cells: (
    n: number,
    read: (n: number) => Promise<Doc<'adminAreaCells'>[]>,
  ) => Promise<Doc<'adminAreaCells'>[] | undefined>;
  area: (
    read: () => Promise<Doc<'adminAreas'> | null>,
  ) => Promise<Doc<'adminAreas'> | null | undefined>;
};

const UNBOUNDED: AreaReads = { cells: (n, read) => read(n), area: (read) => read() };

/** {@link findContainingArea}, its reads made through `reads`: `undefined` when one was refused. */
async function containingAreaWith(
  ctx: QueryCtx,
  level: 'town' | 'county' | 'state',
  point: { lat: number; lng: number },
  reads: AreaReads,
): Promise<Doc<'adminAreas'> | null | undefined> {
  for (const z of allLevels(ADMIN_AREA_LADDER)) {
    const cell = cellForPoint(point, z);
    const rows = await reads.cells(AREA_CELL_CAP, (n) =>
      ctx.db
        .query('adminAreaCells')
        .withIndex('by_cell', (q) =>
          q.eq('z', cell.z).eq('x', cell.x).eq('y', cell.y).eq('level', level),
        )
        .take(n),
    );
    if (rows === undefined) return undefined;
    if (rows.length === AREA_CELL_CAP) {
      console.warn(
        `findContainingArea hit the ${AREA_CELL_CAP}-row cap for ${level} at rung ${z}; a containing area may have been missed (A01).`,
      );
    }
    for (const row of rows) {
      const area = await reads.area(() => ctx.db.get(row.adminAreaId));
      if (area === undefined) return undefined;
      if (area && pointInArea(point, area)) return area;
    }
  }
  return null;
}

/** A town as a where line names it: its own name and its state's two letters ("Enfield", "NH"). */
export type PointTown = { name: string; state: string };

/**
 * **The town a point is in, read within a budget** (Co43: the town on Corpus's Hazard merges) — the
 * same cell lookup and containment test as {@link resolvePlaceForCoord}'s town (one level, so no
 * county or state reads), each read admitted by `budget` at its worst first: a cell's rows at
 * `areaCell`, a boundary at a whole document (its polygon is uncapped). `null` when no town contains
 * the point; `undefined` when the budget ran out first, which a caller says the same way — no town.
 *
 * Its cost: at most one cell read per ladder rung ({@link ADMIN_AREA_LADDER}, ten), each up to
 * {@link AREA_CELL_CAP} small rows, and a boundary read per candidate until one contains the point —
 * the towns whose indexed cells hold it, which tile without overlapping: in practice one to a few.
 */
export async function townAtPoint(
  ctx: QueryCtx,
  point: { lat: number; lng: number },
  budget: ReadBudget,
): Promise<PointTown | null | undefined> {
  const area = await containingAreaWith(ctx, 'town', point, {
    cells: (n, read) =>
      budget.affordsRead('areaCell', n)
        ? budget.takeWeighed('areaCell', n, read)
        : Promise.resolve(undefined),
    area: (read) => budget.measured('adminArea', read),
  });
  return area === undefined
    ? undefined
    : area === null
      ? null
      : { name: area.name, state: area.state };
}

/**
 * Internal migration (run via `pnpm exec convex run`): cell-index every boundary (A01). Paginated
 * like the water-body backfill — `adminAreas` is only single-digit thousands of rows, but a
 * migration that can't resume is a migration you can't safely re-run.
 */
export const backfillCells = internalMutation({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    const numItems = Math.min(500, Math.max(1, batchSize ?? 200));
    const page = await ctx.db.query('adminAreas').paginate({ cursor: cursor ?? null, numItems });
    for (const area of page.page) {
      await syncAdminAreaCells(ctx, area._id, { bbox: area.bbox, level: area.level });
    }
    return { reindexed: page.page.length, cursor: page.continueCursor, isDone: page.isDone };
  },
});

/** The point-derived place label parts stamped onto `reports.place` (Phase 05). */
export interface ResolvedPlace {
  town?: string;
  county?: string;
  state?: string;
}

/**
 * Resolve a coord to its most-specific `{ town?, county?, state? }` (Phase 05). All three levels now
 * come from the same cell-index lookup (a point sits in exactly one of each). The `state` code is
 * taken from the most-specific match's denormalized `state`. Returns `undefined` when nothing
 * contains the point (ocean / outside the imported region), so the caller simply omits `place`.
 * Reused by `reports.create`, GPS (Phase 08) and hazards (Phase 09a).
 */
export async function resolvePlaceForCoord(
  ctx: QueryCtx,
  point: { lat: number; lng: number },
): Promise<ResolvedPlace | undefined> {
  const [town, county, state] = await Promise.all([
    findContainingArea(ctx, 'town', point),
    findContainingArea(ctx, 'county', point),
    findContainingArea(ctx, 'state', point),
  ]);
  const place: ResolvedPlace = {};
  if (town) place.town = town.name;
  if (county) place.county = county.name;
  const stateCode = town?.state ?? county?.state ?? state?.state;
  if (stateCode) place.state = stateCode;
  return place.town || place.county || place.state ? place : undefined;
}

/**
 * Public read: resolve a coord to its place label parts. Thin wrapper over `resolvePlaceForCoord`
 * for tests + a potential "where is this?" hint; `reports.create` calls the helper directly so the
 * label is stamped inside the same mutation (no per-read geocode).
 */
export const resolvePlace = query({
  args: { point: latLng },
  handler: (ctx, { point }) => resolvePlaceForCoord(ctx, point),
});

/**
 * Page the boundary polygons out for an offline region clip — A07a's merge step.
 *
 * **The five-state mask, and the only honest one we have.** The merge reads NHD and 3DHP from *state
 * geodatabases that are not clipped to their states* — New Hampshire's reaches 46.09°N, into Maine
 * and Québec — while OSM arrives as per-state extracts that are. Left unclipped the master list
 * imports Québec (Grand lac Saint-François, Lac Aylmer), Ontario (Hamilton Harbor), New Jersey
 * (Raritan Bay) and 1,300-odd others measured, purely because a neighboring state's download
 * happened to include them.
 *
 * **Counties and towns, not states.** Only three `state` rows exist — Vermont, Maine, Massachusetts
 * — because New Hampshire's and New York's boundary relations reference ways outside their own
 * extract and never close into a polygon. That failure is silent and it is why `resolvePlace`
 * resolves those two through the finer levels instead. The 105 counties and 3,132 towns cover all
 * five states, so their union is the mask.
 *
 * Paged at 100 like `listForReconcile`, for the same reason: a town polygon is not small, and
 * Convex caps a transaction on read *bytes* well before it caps documents.
 */
export const listBoundariesForClip = internalQuery({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    const numItems = Math.min(200, Math.max(1, batchSize ?? 100));
    const page = await ctx.db.query('adminAreas').paginate({ cursor: cursor ?? null, numItems });
    return {
      areas: page.page.map((a) => ({
        level: a.level,
        name: a.name,
        bbox: a.bbox,
        polygon: a.polygon,
      })),
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * Named town centroids, paged, for the destination-seeding script's town→coordinate lookup (A10).
 *
 * The corpus's LLM mention inventory (`training_data/google_group/mentions`) gives towns, not
 * coordinates — the seed matcher disambiguates same-named bodies with a `near` point (`match.ts`'s
 * `MATCH_RADIUS_KM`), so a town name has to become one before it can help. Reuses the point every
 * `adminAreas` row already carries from import — `representativePoint`, falling back to the
 * deprecated `centroid` alias when only the older field was ever populated — rather than recomputing
 * anything: both are interior-ish points on the boundary polygon, and a bbox center is explicitly
 * the wrong shortcut for an L-shaped or multi-part town (the same reasoning `fetchOrigin`'s doc
 * comment gives for lake polygons).
 *
 * Paged like `listBoundariesForClip`; unlike it, only `town`-level rows are returned (the seed's
 * `near` is always a town-scale disambiguator, never a county or state one).
 */
export const listTownCentroids = internalQuery({
  args: { cursor: v.optional(v.string()), batchSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, batchSize }) => {
    const numItems = Math.min(500, Math.max(1, batchSize ?? 200));
    const page = await ctx.db.query('adminAreas').paginate({ cursor: cursor ?? null, numItems });
    const towns = page.page
      .filter((area) => area.level === 'town')
      .map((area) => {
        const point = area.representativePoint ?? area.centroid;
        return { name: area.name, state: area.state, lat: point.lat, lng: point.lng };
      });
    return { towns, cursor: page.continueCursor, isDone: page.isDone };
  },
});

/**
 * Delete named admin areas **and their cell rows** — the superseded-duplicate path (A07a).
 *
 * ## Why this needs to exist at all
 *
 * `adminAreas` had three state rows where it should have had five: New Hampshire's and New York's
 * OSM boundary relations never close into a polygon from a per-state extract, so they were dropped
 * silently at import. The fix imports all five from Census TIGER, which leaves Vermont, Maine and
 * Massachusetts present **twice** — once as `relation/…`, once as `tiger/…`. Two polygons for one
 * state in a containment table is worse than the gap it replaced: `resolvePlace` would resolve
 * through whichever cell it happened to read first, and the two outlines are not identical.
 *
 * ## Why deleting the row is not enough
 *
 * Containment does not scan `adminAreas`; it goes through `adminAreaCells`, and nothing in this file
 * ever removed one. Deleting a row on its own leaves cells pointing at an id that no longer loads —
 * a dangling reference on the read path that resolves a coordinate to nothing, or throws. The cells
 * go first, the row second.
 *
 * **Takes explicit `externalId`s, never a pattern.** A prefix match would have made this a one-line
 * way to empty the table, and the blast radius of a wrong argument here is every place label in the
 * app. Naming the three rows is the point.
 */
export const deleteByExternalIds = internalMutation({
  args: { externalIds: v.array(v.string()) },
  handler: async (ctx, { externalIds }) => {
    let deleted = 0;
    let cellsDeleted = 0;
    const missing: string[] = [];
    const marks = emptyMarks();
    for (const externalId of externalIds) {
      const row = await ctx.db
        .query('adminAreas')
        .withIndex('by_external_id', (q) => q.eq('externalId', externalId))
        .unique();
      if (!row) {
        missing.push(externalId);
        continue;
      }
      const cells = await ctx.db
        .query('adminAreaCells')
        .withIndex('by_area', (q) => q.eq('adminAreaId', row._id))
        .collect();
      for (const cell of cells) {
        await ctx.db.delete(cell._id);
        cellsDeleted++;
      }
      await deleteAreaOutline(ctx, row._id);
      await ctx.db.delete(row._id);
      addAreaChange(marks, row, null);
      deleted++;
    }
    // A boundary gone is the places layer moved: the bodies it reached are marked by place (D364).
    if (deleted > 0) await noteAdminAreasChanged(ctx);
    await enqueueGeoMarks(ctx, marks);
    return { deleted, cellsDeleted, missing };
  },
});

/**
 * Retire the OSM-sourced boundary rows now that TIGER supplies all three levels (A07a).
 *
 * ## Why they cannot simply be left alone
 *
 * TIGER keys on `tiger/<GEOID>` and OSM on `relation/<id>`, so loading TIGER **adds** rows beside the
 * OSM ones rather than replacing them. Every state, county and town then exists twice with two
 * slightly different outlines, and `resolvePlace` resolves through whichever cell it reads first.
 * Two answers for one coordinate is worse than the gap this replaced.
 *
 * ## What TIGER actually fixes, measured
 *
 * - **States: 3 → 5.** New Hampshire's and New York's OSM relations never closed into a polygon.
 * - **Counties: 105 → 116.** New Hampshire was missing Rockingham, its coastal county; New York was
 *   missing ten. Nothing reported either.
 * - **Towns: the overlap goes.** `levelFromAdminLevel` maps OSM `admin_level` **7 and 8 both** to
 *   `town`, and in New York that is 999 towns *plus* 574 villages — and a village sits **inside** a
 *   town. So the stored town layer self-overlapped and containment was order-dependent. TIGER's
 *   county subdivisions do not overlap, which is why the count falls rather than rises.
 *
 * ## Dry by default
 *
 * The same discipline as `pruneBelowAreaFloor`, and for the same reason: this is the only mutation in
 * the file that destroys rows, and it destroys the table every place label in the app reads from.
 * Cells go before rows — containment reads through `adminAreaCells`, so a row deleted without them
 * leaves the read path pointing at nothing.
 */
export const retireOsmSourcedAreas = internalMutation({
  args: {
    apply: v.optional(v.boolean()),
    cursor: v.optional(v.string()),
    batchSize: v.optional(v.number()),
  },
  handler: async (ctx, { apply, cursor, batchSize }) => {
    const numItems = Math.min(500, Math.max(1, batchSize ?? 200));
    const page = await ctx.db.query('adminAreas').paginate({ cursor: cursor ?? null, numItems });

    let wouldDelete = 0;
    let deleted = 0;
    let cellsDeleted = 0;
    const byLevel: Record<string, number> = {};
    const marks = emptyMarks();
    for (const row of page.page) {
      // Anything not from this campaign's TIGER load is superseded by construction: TIGER now covers
      // all three levels for all five states, and the counts are asserted at extract time.
      if (row.externalId.startsWith('tiger/')) continue;
      wouldDelete++;
      byLevel[row.level] = (byLevel[row.level] ?? 0) + 1;
      if (apply !== true) continue;
      const cells = await ctx.db
        .query('adminAreaCells')
        .withIndex('by_area', (q) => q.eq('adminAreaId', row._id))
        .collect();
      for (const cell of cells) {
        await ctx.db.delete(cell._id);
        cellsDeleted++;
      }
      await deleteAreaOutline(ctx, row._id);
      await ctx.db.delete(row._id);
      addAreaChange(marks, row, null);
      deleted++;
    }
    // A boundary gone is the places layer moved: the bodies it reached are marked by place (D364).
    if (deleted > 0) await noteAdminAreasChanged(ctx);
    await enqueueGeoMarks(ctx, marks);
    return {
      scanned: page.page.length,
      wouldDelete,
      deleted,
      cellsDeleted,
      byLevel,
      cursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});
