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
 * The open hazard's mark is always on its own point, whatever crowds it: the others step aside for it, or
 * it's the one that says how many.
 */

/** The farthest a hazard's mark may stand from its hazard, in meters on the ground. About a small hazard's size. */
export const HAZARD_NUDGE_MAX_M = 15;

/** Two marks nearer than this, px across and down, would cover each other: one's face under another's box. */
export const CROWD_PX = 26;

const M_PER_DEG = 111_320;

interface Point {
  x: number;
  y: number;
}

export interface PlacedMark extends Point {
  /** The hazard it's drawn for: the open one, else the most dangerous of those it stands for. */
  id: string;
  /** Every hazard it stands for, its own first. More than one, and it says how many. */
  ids: readonly string[];
}

type Project = (lngLat: [number, number]) => Point;

/** The worst of them speaks for them all: a crossing never covers for the open water beside it. */
const RANK: Record<HazardTone, number> = { danger: 0, healing: 1, passage: 2 };

const crowds = (a: Point, b: Point) =>
  Math.abs(a.x - b.x) < CROWD_PX && Math.abs(a.y - b.y) < CROWD_PX;
const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** The color one mark for several wears. */
export const worstTone = (marks: readonly HazardMarkModel[]): HazardTone =>
  marks.reduce<HazardTone>((worst, m) => (RANK[m.tone] < RANK[worst] ? m.tone : worst), 'passage');

interface Mark extends Point {
  mark: HazardMarkModel;
  open: boolean;
}

/** Whether this mark is the open hazard's: its own, or one folded into it. */
export const standsFor = (mark: HazardMarkModel, hazardId: string | null): boolean =>
  hazardId !== null && (mark.id === hazardId || mark.memberIds?.includes(hazardId) === true);

/** How many px {@link HAZARD_NUDGE_MAX_M} is here, at this zoom. */
function reachAt(project: Project, { lng, lat }: HazardMarkModel): number {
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
    placed.push({ id: m.mark.id, ids: [m.mark.id], ...spot });
  }
  return placed;
}

/** Every hazard's mark, in map px: each of `hazards` is in exactly one's `ids`. */
export function placeHazards(
  project: Project,
  hazards: readonly HazardMarkModel[],
  openId: string | null,
): PlacedMark[] {
  const marks = hazards.map((mark) => {
    const { x, y } = project([mark.lng, mark.lat]);
    return { mark, x, y, open: standsFor(mark, openId) };
  });
  marks.sort((a, b) => Number(b.open) - Number(a.open) || RANK[a.mark.tone] - RANK[b.mark.tone]);
  // Around the first of them, not from one to the next: a line of hazards down a lake is never one mark.
  const crowdsOf: [Mark, ...Mark[]][] = [];
  for (const m of marks) {
    let nearest: [Mark, ...Mark[]] | null = null;
    for (const crowd of crowdsOf)
      if (crowds(crowd[0], m) && (nearest === null || apart(crowd[0], m) < apart(nearest[0], m)))
        nearest = crowd;
    if (nearest) nearest.push(m);
    else crowdsOf.push([m]);
  }
  const placed: PlacedMark[] = [];
  for (const crowd of crowdsOf) {
    const [own] = crowd;
    const row = crowd.length > 1 ? sideBySide(project, crowd) : null;
    const taken = (p: Point) =>
      placed.some((other) => crowds(p, other)) ||
      crowdsOf.some((other) => other !== crowd && crowds(p, other[0]));
    if (row !== null && !row.some(taken)) placed.push(...row);
    else placed.push({ id: own.mark.id, ids: crowd.map((m) => m.mark.id), x: own.x, y: own.y });
  }
  return placed;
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
