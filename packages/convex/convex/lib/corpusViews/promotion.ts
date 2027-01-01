/**
 * **The Promotion candidates lane's rows and items** (B01-7d, board 4.9), behind
 * `lib/corpusTaskViews.ts`' switch: a pin of the last winter that a season's Pre-Season Pass opened
 * with (its task, kind `candidate`), cross-lake — visible, not merged away, not promoted, ranked above
 * zero by `rankPromotionCandidates` (GR34). Its decided tabs, *Promoted* and *Left hidden*, are the
 * season's tasks decided so (`by_season_lane_decision`).
 *
 * A row draws the pin's lake and sub-area (GR42) and town, its type and what it becomes, its shape
 * (`thumb`: the pin's own rings, never the lake's shore — GR44, 7c's GR25 rule), who reported it and
 * when, its confirmations and *gone* votes (*No one voted it gone*: a count of votes, never a state
 * of the ice, GR50), its season line (each confirmation, at most 30, `capped`; when it was voted
 * healed), its description, and its pattern when one holds it (`linkedSubjectId`, GR37 — the
 * opening's snapshot, its winters read from the pattern as it stands). The item adds the shape whole,
 * every confirmation with who made it, and the nearest landmark.
 *
 * **Bounds.** A row reads its pin, its author, its confirmations (at most 31, one range) and its
 * pattern (one point read); an item adds each confirmation's author (at most 30 profiles) and its
 * lake's landmarks (at most `MAX_LANDMARKS_PER_BODY`, small rows). Nothing here reads a lake's outline:
 * the frame's body is the dispatcher's.
 */

import {
  type BodyFeatureType,
  type HazardGeometryKind,
  type HazardType,
  hazardFootprintOf,
  MAX_LANDMARKS_PER_BODY,
  nearestLandmarkWithin,
  promotionTargetFor,
  type Season,
  seasonOf,
  simplifyRing,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc, Id } from '../../_generated/dataModel';
import type { QueryCtx } from '../../_generated/server';
import { placesOf, townsWithStateOf } from '../bodyGeo';
import { currentPassOf, patternOfOnce, pinOfOnce } from '../corpusTaskKinds/pass';
import { TASK_LEFT } from '../corpusTasks';
import type { CorpusPersonRef } from '../corpusTaskViews';
import type { PassRowContext } from './recurrence';
import { type CorpusReader, corpusPersonOf, type LaneViewContext, type ThumbRing } from './shared';

/** A Promotion candidates row's own facts (the frame adds the task, the pin's lake, `can`, the lock). */
export type PromotionRowFacts = {
  lane: 'promotion';
  hazard: Id<'hazards'>;
  /** The pin's lake, as named. */
  lake: string;
  /** The pin's sub-area's name (GR42); `null` with none. */
  place: string | null;
  /** The lake's lead town and state (*Enfield NH*); `null` before its geometry facts. */
  town: string | null;
  type: HazardType;
  /** What it becomes when promoted (`promotionTargetFor`). */
  becomes: BodyFeatureType;
  /** The pin's shape, for *Point, 8 m radius* (the web words it). */
  shape: { kind: HazardGeometryKind; radiusMeters: number | null; bufferMeters: number | null };
  /** The thumbnail: the pin's own shape, simplified (GR44). */
  thumb: ThumbRing[];
  reported: { at: number; by: CorpusPersonRef | null };
  confirms: number;
  /** *Gone* votes: a count of votes, never a state of the ice (GR50). */
  gone: number;
  /** The season line: each confirmation's instant (at most 30, `capped`), and when voted healed. */
  line: { confirmations: number[]; healedAt: number | null; capped: boolean };
  description: string | null;
  /** The pattern holding the pin (GR37, the opening's snapshot); `null` with none. */
  alsoPattern: { id: Id<'hazardRecurrence'>; seen: number; window: number } | null;
};

/** A Promotion candidates item's own facts: the row's, and what its inspector adds. */
export type PromotionItemFacts = PromotionRowFacts & {
  /** The winter the pin was reported in (*Last winter*). */
  season: Season;
  /** The pin's shape whole (`[lng, lat]` rings) and its author (*as Kate drew it*). */
  rings: [number, number][][];
  /** Every confirmation (at most 30, `capped`), with who made it. */
  confirmations: { at: number; by: CorpusPersonRef | null }[];
  confirmationsCapped: boolean;
  /** The nearest landmark to the pin (GR42); `null` with none. */
  nearLandmark: string | null;
};

/** Confirmations a row's season line and an item draw at most; past it, `capped`. */
export const CONFIRMATIONS_SHOWN = 30;
/** Points a thumbnail ring keeps at most (drawn at a card's size: a few dozen are plenty). */
export const THUMB_POINTS = 48;
/** Sides of the polygon a point-and-radius thumbnail draws its circle as. */
const CIRCLE_SIDES = 24;
const M_PER_DEG_LAT = 111_320;

// ── Shapes (a pin's, a pattern's representative's: their own rings, never a lake's) ───────────────

/** What a shape is stored as: a pin's or a pattern's (the same primitives, D51). */
export type StoredShape = Pick<Doc<'hazards'>, 'geometryKind' | 'geometry' | 'radiusMeters'> & {
  bufferMeters?: number;
};

/** A circle around `[lng, lat]` of `radiusM`, as one closed ring. */
function circleRing(center: [number, number], radiusM: number): [number, number][] {
  const [lng, lat] = center;
  const dLat = radiusM / M_PER_DEG_LAT;
  const dLng = radiusM / (M_PER_DEG_LAT * Math.max(0.01, Math.cos((lat * Math.PI) / 180)));
  const ring: [number, number][] = [];
  for (let i = 0; i <= CIRCLE_SIDES; i++) {
    const a = (2 * Math.PI * (i % CIRCLE_SIDES)) / CIRCLE_SIDES;
    ring.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return ring;
}

/**
 * **A stored shape's rings, whole** (`[lng, lat]`): a polygon's rings; a line as the band the map
 * draws round it (its buffer, `hazardFootprintOf` — a line has no area, and closing its vertices into
 * a ring would draw one the report never covered, or none for two vertices); a point with its radius
 * as the circle it warns about, a bare point as itself. The item's *Becomes* draws them; the
 * thumbnail simplifies them ({@link thumbOf}). A band costs under 2 ms at the vertex cap.
 */
export function ringsOfShape(shape: StoredShape): [number, number][][] {
  const g = shape.geometry as { type: string; coordinates: unknown };
  if (g.type === 'Polygon') {
    return (g.coordinates as number[][][]).map((r) =>
      r.map((p) => [p[0], p[1]] as [number, number]),
    );
  }
  if (g.type === 'LineString') {
    const band = hazardFootprintOf({
      geometryKind: shape.geometryKind,
      geometry: shape.geometry,
      ...(shape.bufferMeters !== undefined ? { bufferMeters: shape.bufferMeters } : {}),
    } as Parameters<typeof hazardFootprintOf>[0]);
    if (band?.type === 'Polygon') return [outerRing(band.coordinates[0])];
    if (band?.type === 'MultiPolygon') return band.coordinates.map((poly) => outerRing(poly[0]));
    return [];
  }
  const [lng, lat] = g.coordinates as [number, number];
  return shape.radiusMeters !== undefined && shape.radiusMeters > 0
    ? [circleRing([lng, lat], shape.radiusMeters)]
    : [[[lng, lat]]];
}

/** A footprint's outer ring as `[lng, lat]` pairs. */
function outerRing(ring: number[][] | undefined): [number, number][] {
  return (ring ?? []).map((p) => [p[0], p[1]] as [number, number]);
}

/** A stored shape's thumbnail (GR44): its own rings, each simplified, drawn at its own scale. */
export function thumbOf(shape: StoredShape): ThumbRing[] {
  return ringsOfShape(shape).map((ring) =>
    ring.length > THUMB_POINTS ? simplifyRing(ring, THUMB_POINTS) : ring,
  );
}

/** A shape's representative point (`{ lat, lng }`), for the nearest landmark: a point's own, else its first vertex. */
function anchorOf(shape: StoredShape): { lat: number; lng: number } | null {
  const g = shape.geometry as unknown as { type: string; coordinates: [number, number] };
  if (g.type === 'Point') return { lat: g.coordinates[1], lng: g.coordinates[0] };
  // A line's own first vertex, not its band's.
  if (g.type === 'LineString') {
    const at = (g.coordinates as unknown as number[][])[0];
    return at === undefined ? null : { lat: at[1] as number, lng: at[0] as number };
  }
  const first = ringsOfShape(shape)[0]?.[0];
  return first === undefined ? null : { lat: first[1], lng: first[0] };
}

/** How far off a shape's first point a landmark can be and staff still read *Near* it. */
const NEAR_LANDMARK_M = 500;

/**
 * **The nearest landmark to a shape** (GR42): one lake's live landmarks (at most
 * `MAX_LANDMARKS_PER_BODY`), the nearest within {@link NEAR_LANDMARK_M}; its
 * name, or `null` with none near. *Near Black Point* — never a phrase between two landmarks.
 */
export async function nearestLandmarkOf(
  ctx: QueryCtx,
  waterBodyId: Id<'waterBodies'>,
  shape: StoredShape,
): Promise<string | null> {
  const at = anchorOf(shape);
  if (at === null) return null;
  const landmarks = await ctx.db
    .query('bodyLandmarks')
    .withIndex('by_water_body_removed', (q) =>
      q.eq('waterBodyId', waterBodyId).eq('removedAt', undefined),
    )
    .take(MAX_LANDMARKS_PER_BODY);
  return nearestLandmarkWithin(at, landmarks, NEAR_LANDMARK_M)?.name ?? null;
}

/** A person as a row names them, read once a request; `null` when the profile is gone. */
export async function personOf(
  r: CorpusReader,
  id: Id<'profiles'> | undefined,
): Promise<CorpusPersonRef | null> {
  return corpusPersonOf(await r.profile(id));
}

// ── The row and the item ─────────────────────────────────────────────────────────────────────────

/** The pin a task names, or the refusal a task whose pin is gone answers (drift: no write deletes one). */
async function pinOfTask(r: CorpusReader, task: Doc<'corpusTasks'>): Promise<Doc<'hazards'>> {
  const hazard = await pinOfOnce(r.ctx, task.subjectId);
  if (hazard === null) throw new ConvexError(TASK_LEFT.gone);
  return hazard;
}

/** A pin's confirmations that it is still there, oldest first: at most {@link CONFIRMATIONS_SHOWN}. */
async function stillThereOf(ctx: QueryCtx, hazardId: Id<'hazards'>) {
  const rows = await ctx.db
    .query('hazardConfirmations')
    .withIndex('by_hazard_and_verdict', (q) =>
      q.eq('hazardId', hazardId).eq('verdict', 'still_there'),
    )
    .take(CONFIRMATIONS_SHOWN + 1);
  return { rows: rows.slice(0, CONFIRMATIONS_SHOWN), capped: rows.length > CONFIRMATIONS_SHOWN };
}

/** The lake's lead town and state, from its geometry facts (`placesOf`); `null` before them. */
function townOf(geo: Doc<'bodyGeoFacts'> | null): string | null {
  const town = townsWithStateOf(placesOf(geo))?.[0];
  if (town === undefined) return null;
  return town.state ? `${town.name}, ${town.state}` : town.name;
}

/** The facts a row draws, from the pin and what the task recorded at the opening. */
async function promotionFactsOf(
  { r, task, lake, geo }: PassRowContext,
  hazard: Doc<'hazards'>,
  confirmations: { rows: Doc<'hazardConfirmations'>[]; capped: boolean },
): Promise<PromotionRowFacts> {
  const pattern =
    task.linkedSubjectId === undefined ? null : await patternOfOnce(r.ctx, task.linkedSubjectId);
  return {
    lane: 'promotion',
    hazard: hazard._id,
    lake,
    place: hazard.subAreaName ?? null,
    town: townOf(geo),
    type: hazard.type,
    // A candidate ranks above zero only with a target (`promotionPriority`), so one is always found.
    becomes: (promotionTargetFor(hazard.type) ?? 'recurring_pressure_ridge') as BodyFeatureType,
    shape: {
      kind: hazard.geometryKind,
      radiusMeters: hazard.radiusMeters ?? null,
      // None of its own on a stretch of shore (D554), which is an outline and nothing round it.
      bufferMeters: hazard.bufferMeters || null,
    },
    thumb: thumbOf(hazard),
    reported: { at: hazard.firstReportedAt, by: await personOf(r, hazard.createdByUserId) },
    confirms: hazard.confirmCount,
    gone: hazard.goneCount,
    line: {
      confirmations: confirmations.rows.map((c) => c.createdAt),
      healedAt: hazard.status === 'archived' ? (hazard.leftLakeAt ?? null) : null,
      capped: confirmations.capped,
    },
    description: hazard.description ?? null,
    alsoPattern:
      pattern === null
        ? null
        : { id: pattern._id, seen: pattern.seasonsObserved.length, window: pattern.windowSeasons },
  };
}

/** A Promotion candidates row (board 4.9's card). */
export async function promotionRowOf(view: PassRowContext): Promise<PromotionRowFacts> {
  const hazard = await pinOfTask(view.r, view.task);
  return promotionFactsOf(view, hazard, await stillThereOf(view.r.ctx, hazard._id));
}

/** A Promotion candidates item (board 4.9's inspector). */
export async function promotionItemOf(view: LaneViewContext): Promise<PromotionItemFacts> {
  const hazard = await pinOfTask(view.r, view.task);
  const confirmations = await stillThereOf(view.r.ctx, hazard._id);
  const facts = await promotionFactsOf({ ...view, lake: view.body.name }, hazard, confirmations);
  const people: { at: number; by: CorpusPersonRef | null }[] = [];
  for (const c of confirmations.rows) {
    people.push({ at: c.createdAt, by: await personOf(view.r, c.userId) });
  }
  return {
    ...facts,
    season: seasonOf(hazard.firstReportedAt),
    rings: ringsOfShape(hazard),
    confirmations: people,
    confirmationsCapped: confirmations.capped,
    nearLandmark: await nearestLandmarkOf(view.r.ctx, hazard.waterBodyId, hazard),
  };
}

/** What `listPage` asks of a decided tab: the season's tasks decided so, newest first. */
export type PromotionTabArgs = {
  tab: 'promoted' | 'leftHidden';
  cursor: string | null;
  endCursor: string | null;
  pageSize: number;
};

/**
 * One page of a decided tab's **tasks** (`by_season_lane_decision`, `eq` on the season, lane, status
 * and decision): the dispatcher builds each row (`rowOf`), as for any task page.
 */
export type PromotionTabTasks = {
  tasks: Doc<'corpusTasks'>[];
  isDone: boolean;
  continueCursor: string;
  splitCursor?: string;
  pageStatus?: string;
};

/** The season a pass lane's tabs read: the current pass's, else the newest pass's, else none. */
export async function passSeasonOfTabs(ctx: QueryCtx): Promise<Season | null> {
  const current = await currentPassOf(ctx);
  if (current !== null) return current.season;
  const newest = await ctx.db.query('corpusPasses').withIndex('by_season').order('desc').first();
  return newest?.season ?? null;
}

/**
 * **A decided tab's tasks** (*Promoted*, *Left hidden*): the season's Promotion tasks decided so,
 * newest decision first, one `.paginate()` in the `endCursor` chain — the decision in the index, so
 * one decision's rows never fill a page the other's tab reads.
 */
export async function promotionTabTasks(
  r: CorpusReader,
  args: PromotionTabArgs,
): Promise<PromotionTabTasks> {
  const season = await passSeasonOfTabs(r.ctx);
  if (season === null) return { tasks: [], isDone: true, continueCursor: '' };
  const decision = args.tab === 'promoted' ? 'promoted' : 'left_hidden';
  const page = await r.ctx.db
    .query('corpusTasks')
    .withIndex('by_season_lane_decision', (q) =>
      q
        .eq('season', season)
        .eq('lane', 'promotion')
        .eq('status', 'decided')
        .eq('decision', decision),
    )
    .order('desc')
    .paginate({
      cursor: args.cursor,
      numItems: args.pageSize,
      ...(args.endCursor !== null ? { endCursor: args.endCursor } : {}),
    });
  return {
    tasks: page.page,
    isDone: page.isDone,
    continueCursor: page.continueCursor,
    ...(page.splitCursor ? { splitCursor: page.splitCursor } : {}),
    ...(page.pageStatus ? { pageStatus: page.pageStatus } : {}),
  };
}
