import { haversineMeters } from '@skating/core';
import { MARK_BOX } from '@/components/kit/map-marks';
import type { HazardMarkModel, HazardTone } from './mapDerive';

/**
 * **Where each hazard's mark stands, at any zoom.** A mark is on its hazard, or so near that nobody would
 * be sent to the wrong ice by it:
 *
 * - on its own point, wherever it has the room;
 * - side by side with the ones it would cover, while that moves none of them more than
 *   {@link HAZARD_NUDGE_MAX_M} on the ground;
 * - further out than that, one mark for all of them, on the point of one and saying how many
 *   (`PlacedMark.ids`). Pressing it lets the skater choose.
 *
 * **"Here" is a place** ({@link HAZARDS_HERE_MAX_M}). Hazards further apart than that are only close because
 * the map is far out, so each keeps a mark on its own ice for as long as one can be seen and pressed there,
 * lying over its neighbor's edge if it has to. Only where they'd be drawn one on top of the other is there one
 * mark for them, and that one is `spread`: it says they're in this part of the lake, never that they're
 * here, it's drawn to look it, and a press goes in to where they come apart.
 *
 * The open hazard's mark is always on its own point, whatever crowds it: the others step aside for it, or
 * it's the one that says how many.
 */

/** The farthest a hazard's mark may stand from its hazard, in meters on the ground. About a small hazard's size. */
export const HAZARD_NUDGE_MAX_M = 15;

/** Two marks nearer than this, px across and down, would cover each other: one's face under another's box. */
export const CROWD_PX = 26;

/**
 * How far from a numbered mark the hazards it calls "here" can be, in meters on the ground: what someone
 * standing at the one would see. Further than that, a skater sent to the mark would miss them.
 */
export const HAZARDS_HERE_MAX_M = 50;

/** Nearer than this, px, one mark hides another: of a 16 px face, too little is left to see or press. */
export const HIDDEN_PX = 14;

const M_PER_DEG = 111_320;

interface Point {
  x: number;
  y: number;
}
type LngLat = Pick<HazardMarkModel, 'lng' | 'lat'>;
/** As much of a hazard as says where its mark goes: the region map's model, or a sheet's. */
type Placeable = Pick<HazardMarkModel, 'id' | 'lng' | 'lat' | 'tone' | 'memberIds'>;

export interface PlacedMark extends Point {
  /** The hazard it's drawn for: the open one, else the most dangerous of those it stands for. */
  id: string;
  /** Every hazard it stands for, its own first. More than one, and it says how many. */
  ids: readonly string[];
  /** They aren't together on the ground, only this far out. */
  spread: boolean;
}

type Project = (lngLat: [number, number]) => Point;

/** The worst of them speaks for them all: a crossing never covers for the open water beside it. */
export const TONE_RANK: Record<HazardTone, number> = {
  danger: 0,
  healing: 1,
  dicey: 2,
  passage: 3,
};

const within = (px: number) => (a: Point, b: Point) =>
  Math.abs(a.x - b.x) < px && Math.abs(a.y - b.y) < px;
const crowds = within(CROWD_PX);
const hides = within(HIDDEN_PX);

/** Near enough on the ground for one mark to say both are here. */
export const together = (a: LngLat, b: LngLat): boolean =>
  haversineMeters(a, b) <= HAZARDS_HERE_MAX_M;
const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The color one mark for several wears. */
export const worstTone = (marks: readonly Pick<HazardMarkModel, 'tone'>[]): HazardTone =>
  marks.reduce<HazardTone>(
    (worst, m) => (TONE_RANK[m.tone] < TONE_RANK[worst] ? m.tone : worst),
    'passage',
  );

interface Mark extends Point {
  mark: Placeable;
  open: boolean;
}

/** Whether this mark is the open hazard's: its own, or one folded into it. */
export const standsFor = (
  mark: Pick<HazardMarkModel, 'id' | 'memberIds'>,
  hazardId: string | null,
): boolean =>
  hazardId !== null && (mark.id === hazardId || mark.memberIds?.includes(hazardId) === true);

/** How many px {@link HAZARD_NUDGE_MAX_M} is here, at this zoom. */
function reachAt(project: Project, { lng, lat }: LngLat): number {
  const step = 0.001;
  return (
    (apart(project([lng, lat]), project([lng, lat + step])) / (step * M_PER_DEG)) *
    HAZARD_NUDGE_MAX_M
  );
}

/** The marks in a row, west to east and none past its reach; `null` where one would have to be. */
function sideBySide(project: Project, crowd: readonly Mark[]): PlacedMark[] | null {
  const row = [...crowd].sort((a, b) => a.x - b.x);
  const open = row.findIndex((m) => m.open);
  const mean = (of: (m: Mark) => number) => row.reduce((sum, m) => sum + of(m), 0) / row.length;
  const at = open === -1 ? null : (row[open] as Mark);
  const first = at ? at.x - open * MARK_BOX : mean((m) => m.x) - ((row.length - 1) / 2) * MARK_BOX;
  const y = at ? at.y : mean((m) => m.y);
  const placed: PlacedMark[] = [];
  for (const [i, m] of row.entries()) {
    const spot = { x: first + i * MARK_BOX, y };
    if (apart(spot, m) > reachAt(project, m.mark)) return null;
    placed.push({ id: m.mark.id, ids: [m.mark.id], spread: false, ...spot });
  }
  return placed;
}

/** Every hazard's mark, in map px: each of `hazards` is in exactly one's `ids`. */
export function placeHazards(
  project: Project,
  hazards: readonly Placeable[],
  openId: string | null,
): PlacedMark[] {
  const marks = hazards.map((mark) => {
    const { x, y } = project([mark.lng, mark.lat]);
    return { mark, x, y, open: standsFor(mark, openId) };
  });
  marks.sort(
    (a, b) => Number(b.open) - Number(a.open) || TONE_RANK[a.mark.tone] - TONE_RANK[b.mark.tone],
  );
  // Around the first of them, not from one to the next: a line of hazards down a lake is never one mark.
  const crowdsOf: [Mark, ...Mark[]][] = [];
  for (const m of marks) {
    // In with what it's beside on the ground first, then with what would hide it.
    const joins = [
      (own: Mark) => crowds(own, m) && together(own.mark, m.mark),
      (own: Mark) => hides(own, m),
    ];
    let nearest: [Mark, ...Mark[]] | null = null;
    for (const joinsWith of joins) {
      for (const crowd of crowdsOf)
        if (joinsWith(crowd[0]) && (nearest === null || apart(crowd[0], m) < apart(nearest[0], m)))
          nearest = crowd;
      if (nearest !== null) break;
    }
    if (nearest) nearest.push(m);
    else crowdsOf.push([m]);
  }
  const placed: PlacedMark[] = [];
  for (const crowd of crowdsOf) {
    const [own] = crowd;
    const spread = crowd.some((m) => !together(own.mark, m.mark));
    const row = crowd.length > 1 && !spread ? sideBySide(project, crowd) : null;
    const taken = (p: Point) =>
      placed.some((other) => crowds(p, other)) ||
      crowdsOf.some((other) => other !== crowd && crowds(p, other[0]));
    if (row !== null && !row.some(taken)) placed.push(...row);
    else {
      const ids = crowd.map((m) => m.mark.id);
      placed.push({ id: own.mark.id, ids, spread, x: own.x, y: own.y });
    }
  }
  return placed;
}

/**
 * How much closer in, in zoom levels, hazards that aren't together each have a mark by themselves; `null`
 * where the map can't get that close.
 */
export function zoomsToPart(
  project: Project,
  marks: readonly HazardMarkModel[],
  zoomsLeft: number,
): number | null {
  const at = marks.map((m) => project([m.lng, m.lat]));
  let closest = Number.POSITIVE_INFINITY;
  for (const [i, a] of marks.entries())
    for (const [j, b] of marks.entries()) {
      if (j <= i || together(a, b)) continue;
      const [p, q] = [at[i] as Point, at[j] as Point];
      closest = Math.min(closest, Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y)));
    }
  const zooms = Math.max(0, Math.log2(WORTH_A_LOOK_PX / closest));
  return zooms > 0 && zooms <= zoomsLeft ? zooms : null;
}

/** The least room, px, two hazards want between them for a closer look to be worth taking. */
const WORTH_A_LOOK_PX = 2 * CROWD_PX;

/**
 * Whether these are places to be gone to rather than chosen between: on more than one lake, and far enough
 * apart that the map can still get close enough to show each by itself.
 */
export function worthZoomingTo(
  project: Project,
  marks: readonly HazardMarkModel[],
  zoomsLeft: number,
): boolean {
  if (new Set(marks.map((m) => m.bodyId)).size < 2) return false;
  const points = marks.map((m) => project([m.lng, m.lat]));
  const span = (of: (p: Point) => number) =>
    Math.max(...points.map(of)) - Math.min(...points.map(of));
  return (
    Math.max(
      span((p) => p.x),
      span((p) => p.y),
    ) *
      2 ** zoomsLeft >=
    WORTH_A_LOOK_PX
  );
}

/**
 * Whether a press on one mark for several goes in to them rather than asking which, and how far: only as far
 * as parts the ones that aren't together, so the lake around them still says where they are.
 */
export function wayIn(
  map: { project: Project; getZoom: () => number; getMaxZoom: () => number },
  marks: readonly HazardMarkModel[],
  spread: boolean,
): { maxZoom?: number } | null {
  const project: Project = (lngLat) => map.project(lngLat);
  const zoomsLeft = map.getMaxZoom() - map.getZoom();
  const closer = spread ? zoomsToPart(project, marks, zoomsLeft) : null;
  if (closer !== null) return { maxZoom: map.getZoom() + closer };
  return worthZoomingTo(project, marks, zoomsLeft) ? {} : null;
}
