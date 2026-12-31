import {
  carried,
  type HazardType,
  type LatLng,
  offersShoreBand,
  shorePointNear,
  sizedFor,
  spotOnWater,
} from '@skating/core';

import type { HazardDraft, HazardDrawKind } from '@/stores/hazardDraftStore';

import {
  type BodyPolygon,
  deriveShore,
  drawnPoints,
  isClosedArea,
  isDense,
  isFull,
  leftBehind,
  settle,
  shapeOf,
  undoPlacement,
} from './hazardFlowModel';

/**
 * Changing a hazard after it's drawn, pure: every handle the map offers (`DrawingEditor`), what moving
 * one does, and the steps back and forward again. A mouse, a finger and the arrow keys all come
 * through here, so a drawing can't be changed by one of them in a way the others can't undo.
 *
 * Nothing here makes a hazard smaller than it was marked: a point goes where it's put, and what falls
 * on land is trimmed from what's shown, not from the drawing (D3, D508).
 */

/** Something on the map to take hold of. */
export type Handle =
  /** A point of a line, a corner of an area, an end of a stretch of shore, or a spot's middle. */
  | { role: 'point'; index: number }
  /** The middle of a side: taking hold of it makes a new point there, after point `index`. */
  | { role: 'between'; index: number }
  /** The drawing as a whole. */
  | { role: 'whole' }
  /** A spot's edge, which sets how far across it is. */
  | { role: 'size' };

/**
 * How near a ridge or a crack a crossing is put, or let go of, to go on its line, px on screen: well past
 * what a finger covers, and the same for a mouse. The one setting for it. What's drawn of a wide one counts
 * as well, however close in the map is (`onCrossable`), and zooming in is how to put one beside it.
 */
export const CROSSING_SNAP_PX = 36;

/** The smallest and largest a spot can be pulled to, meters out from its middle: its own steps' ends. */
export const SPOT_RADIUS_RANGE_M = { min: 5, max: 400 } as const;

const middleOf = (a: LatLng, b: LatLng): LatLng => ({
  lat: (a.lat + b.lat) / 2,
  lng: (a.lng + b.lng) / 2,
});

/** The sides a point can be added to: `[index, where its handle stands]`. None on a spot or a shore. */
export function sidesOf(draft: HazardDraft): { index: number; at: LatLng }[] {
  if (draft.drawKind !== 'line' && draft.drawKind !== 'area') return [];
  if (isFull(draft) || isDense(draft)) return [];
  const points = drawnPoints(draft);
  return points.flatMap((from, index) => {
    const to = points[index + 1] ?? (isClosedArea(draft) ? points[0] : undefined);
    return to === undefined ? [] : [{ index, at: middleOf(from, to) }];
  });
}

function withPoints(draft: HazardDraft, points: LatLng[]): HazardDraft {
  const { shape } = draft;
  if (shape === null) return draft;
  if (shape.geometryKind === 'point_radius') {
    return settle({ ...draft, shape: { ...shape, coord: points[0] ?? null } });
  }
  return settle({ ...draft, shape: { ...shape, vertices: points } });
}

/** The stretch of shore between two ends, each stood on the shore nearest it. */
function withEnds(draft: HazardDraft, ends: LatLng[], polygon: BodyPolygon | null): HazardDraft {
  if (draft.shore === null) return draft;
  const taps = ends.map((end) => (polygon && shorePointNear(polygon, end)) || end);
  return deriveShore({ ...draft, shore: { ...draft.shore, taps, refusal: null } }, polygon);
}

/**
 * The drawing with one handle moved from `from` to `to`, or `null` where it can't go: a spot wholly
 * off its lake, or a stretch of shore let go of too far from any.
 */
export function moveHandle(
  draft: HazardDraft,
  handle: Handle,
  to: LatLng,
  polygon: BodyPolygon | null,
  from: LatLng = to,
): HazardDraft | null {
  const { shape } = draft;
  const points = drawnPoints(draft);
  if (shape === null) return null;
  if (handle.role === 'size') return null;
  if (handle.role === 'between') {
    const added = [...points];
    added.splice(handle.index + 1, 0, to);
    return withPoints(draft, added);
  }
  const moved =
    handle.role === 'whole'
      ? carried(points, from, to)
      : points.map((p, i) => (i === handle.index ? to : p));
  if (draft.drawKind === 'shore') {
    const next = withEnds(draft, moved, polygon);
    return next.shore?.refusal === 'tap_off_shore' ? null : next;
  }
  if (shape.geometryKind === 'point_radius') {
    const at = polygon ? spotOnWater(moved[0] as LatLng, shape.radiusMeters, polygon) : moved[0];
    return at ? withPoints(draft, [at]) : null;
  }
  return withPoints(draft, moved);
}

/**
 * The drawing while a handle is still held: where the pointer has it, on the lake or not, and nothing
 * worked out that a large lake would make slow. Letting go settles it ({@link moveHandle}).
 */
export function previewHandle(
  draft: HazardDraft,
  handle: Handle,
  to: LatLng,
  from: LatLng,
): HazardDraft {
  if (draft.drawKind !== 'shore' || draft.shore === null) {
    return moveHandle(draft, handle, to, null, from) ?? draft;
  }
  const ends = drawnPoints(draft);
  const taps =
    handle.role === 'whole'
      ? carried(ends, from, to)
      : ends.map((p, i) => (handle.role === 'point' && i === handle.index ? to : p));
  return { ...draft, shore: { ...draft.shore, taps } };
}

/**
 * How far from its middle a spot's edge is, pulled to `pulled` by a handle that stands at `stood`. Any unit,
 * the same for all three. On a small spot the handle stands further out than the edge, so as to be told from
 * the middle: pulled in from there the edge goes in with it, down to nothing at the middle, and pulled out
 * it goes out as far as the handle does.
 */
export function pulledEdge(edge: number, stood: number, pulled: number): number {
  return pulled < stood ? (edge * pulled) / stood : edge + (pulled - stood);
}

/** A spot pulled to a size, meters from its middle to its edge. */
export function resizeSpot(draft: HazardDraft, radiusMeters: number): HazardDraft {
  if (draft.shape?.geometryKind !== 'point_radius') return draft;
  const { min, max } = SPOT_RADIUS_RANGE_M;
  const radius = Math.min(max, Math.max(min, radiusMeters));
  return settle({ ...draft, shape: { ...draft.shape, radiusMeters: radius } });
}

/**
 * A line or an area without one of its points. Left with too few to be one, it goes back to being
 * drawn, so the next tap adds to it.
 */
export function removePoint(draft: HazardDraft, index: number): HazardDraft {
  if (draft.drawKind !== 'line' && draft.drawKind !== 'area') return draft;
  const points = drawnPoints(draft);
  if (points[index] === undefined) return draft;
  const left = points.filter((_, i) => i !== index);
  if (draft.drawKind === 'line') {
    return { ...withPoints(draft, left), placing: draft.placing || left.length < 2 };
  }
  const open = draft.ringOpen === true || left.length < 3;
  return { ...withPoints({ ...draft, ringOpen: open }, left), placing: draft.placing || open };
}

/** Is there an area here to close: three corners down, and its last side not drawn? */
export function canClose(draft: HazardDraft): boolean {
  return draft.drawKind === 'area' && draft.ringOpen === true && drawnPoints(draft).length >= 3;
}

/** The area's last side, drawn on purpose: its first corner pressed, or Done. */
export function closeArea(draft: HazardDraft): HazardDraft {
  return canClose(draft) ? { ...settle({ ...draft, ringOpen: false }), placing: false } : draft;
}

// ── Beside a point ────────────────────────────────────────────────────────────────────────────

/** A box on the map, px from its top left. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const sharedBy = (a: Box, b: Box): number =>
  Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));

/** How finely the map is gone over for a free place, px. */
const LOOK_PX = 8;

/**
 * Where a button about a point stands: over it, or under it, or to a side, and failing those the nearest
 * place on the map that's clear of everything else there is to press. Whole on the map always. With nowhere
 * clear, where it covers least.
 */
export function besidePoint(
  [x, y]: readonly [number, number],
  { width, height }: Pick<Box, 'width' | 'height'>,
  gap: number,
  taken: readonly Box[],
  map: Pick<Box, 'width' | 'height'>,
): { left: number; top: number } {
  const [right, foot] = [Math.max(0, map.width - width), Math.max(0, map.height - height)];
  const on = ([left, top]: readonly [number, number]) => ({
    left: Math.min(right, Math.max(0, left)),
    top: Math.min(foot, Math.max(0, top)),
  });
  const own: Box = { left: x - gap, top: y - gap, width: 2 * gap, height: 2 * gap };
  const covers = (at: { left: number; top: number }) =>
    [own, ...taken].reduce((sum, box) => sum + sharedBy({ ...at, width, height }, box), 0);
  const beside = [
    on([x - width / 2, y - gap - height]),
    on([x - width / 2, y + gap]),
    on([x + gap, y - height / 2]),
    on([x - gap - width, y - height / 2]),
  ];
  const clear = beside.find((at) => covers(at) === 0);
  if (clear !== undefined) return clear;
  const anywhere: { left: number; top: number }[] = [];
  for (let top = 0; top <= foot; top += LOOK_PX)
    for (let left = 0; left <= right; left += LOOK_PX) anywhere.push({ left, top });
  // By its nearest edge: a wide button's middle is a long way off when it's right beside the point.
  const past = (from: number, size: number, at: number) => Math.max(from - at, 0, at - from - size);
  const off = ({ left, top }: { left: number; top: number }) =>
    Math.hypot(past(left, width, x), past(top, height, y));
  const middle = ({ left, top }: { left: number; top: number }) =>
    Math.hypot(left + width / 2 - x, top + height / 2 - y);
  anywhere.sort((a, b) => off(a) - off(b) || middle(a) - middle(b));
  return (
    anywhere.find((at) => covers(at) === 0) ??
    [...beside, ...anywhere].reduce((best, at) => (covers(at) < covers(best) ? at : best))
  );
}

/** How far a box stands from a point, px: none when the point's in it. */
export const farFrom = ([x, y]: readonly [number, number], box: Box): number =>
  Math.hypot(
    Math.max(box.left - x, 0, x - box.left - box.width),
    Math.max(box.top - y, 0, y - box.top - box.height),
  );

/** So many times the way it would like to be from a point, and a button is out of a finger's reach of it. */
const OUT_OF_REACH = 1.5;

/**
 * The same, with one thing in the way that can give its place up: only when the button's out of reach else.
 * Along the top of the map the handle for the whole drawing had the place under the point, and the button
 * dropped below both.
 */
export function besidePointOver(
  at: readonly [number, number],
  size: Pick<Box, 'width' | 'height'>,
  gap: number,
  taken: readonly Box[],
  yields: Box | null,
  map: Pick<Box, 'width' | 'height'>,
): { left: number; top: number; over: boolean } {
  const all = besidePoint(at, size, gap, yields === null ? taken : [...taken, yields], map);
  if (yields === null) return { ...all, over: false };
  const far = farFrom(at, { ...all, ...size });
  if (far <= gap * OUT_OF_REACH) return { ...all, over: false };
  const without = besidePoint(at, size, gap, taken, map);
  const chosen = farFrom(at, { ...without, ...size }) < far ? without : all;
  return { ...chosen, over: sharedBy({ ...chosen, ...size }, yields) > 0 };
}

/** How far the handle for the whole drawing goes from under it to be clear of the rest, in handles. */
const WHOLE_REACH = 5;

/**
 * Where the handle that moves the whole drawing stands: where it would like to (`at`), or the nearest place to
 * that, on the map, where it's over none of the other handles. A finger on two of them at once had moved a
 * point, or added one, that they meant to leave. Clear of the map's own buttons (`controls`) as well, where it
 * can be: the points come first. With nowhere clear within reach, where it would like to.
 */
export function clearOfHandles(
  at: readonly [number, number],
  span: number,
  handles: readonly (readonly [number, number])[],
  room: { left: number; right: number; top: number; bottom: number },
  controls: readonly Box[] = [],
): [number, number] {
  const clear = ([x, y]: readonly [number, number]) =>
    // Put just so far from a point, it's a hair nearer as often as not, and would jump as the map moves.
    handles.every(([hx, hy]) => Math.max(Math.abs(hx - x), Math.abs(hy - y)) >= span - 0.5) &&
    controls.every(
      (box) =>
        sharedBy({ left: x - span / 2, top: y - span / 2, width: span, height: span }, box) === 0,
    );
  if (clear(at)) return [at[0], at[1]];
  const far = WHOLE_REACH * span;
  let best: { x: number; y: number; off: number } | null = null;
  // Under the drawing before over it, as it's looked for: only a nearer one takes its place.
  for (let dy = far; dy >= -far; dy -= LOOK_PX / 2)
    for (let dx = -far; dx <= far; dx += LOOK_PX / 2) {
      const [x, y, off] = [at[0] + dx, at[1] + dy, Math.hypot(dx, dy)];
      if (off > far || (best !== null && off >= best.off)) continue;
      if (x < room.left || x > room.right || y < room.top || y > room.bottom) continue;
      if (clear([x, y])) best = { x, y, off };
    }
  if (best !== null) return [best.x, best.y];
  return controls.length > 0 ? clearOfHandles(at, span, handles, room) : [at[0], at[1]];
}

// ── Steps back and forward ────────────────────────────────────────────────────────────────────

/**
 * What a step back puts back: the drawing alone, never the words or the photos. Nor the kind, unless one of
 * them is a stretch of shore the other's kind isn't drawn along: those go back and forward together.
 */
type Drawing = Pick<HazardDraft, 'drawKind' | 'shape' | 'shore' | 'hazardType'> & {
  ringOpen: boolean;
};

export interface DrawingHistory {
  past: readonly Drawing[];
  future: readonly Drawing[];
}

export const NO_HISTORY: DrawingHistory = { past: [], future: [] };

/** More steps than anyone takes back, and few enough to hold. */
const MAX_STEPS = 100;

const drawingOf = ({
  drawKind,
  shape,
  shore,
  ringOpen,
  hazardType,
  drawnAs,
}: HazardDraft): Drawing => ({
  drawKind,
  shape,
  shore,
  // While another's being picked, it's still a drawing of what it was.
  hazardType: hazardType ?? drawnAs ?? null,
  ringOpen: ringOpen === true,
});

/** Did this change what's drawn, rather than only whether the map is listening? */
export function drewSomething(before: HazardDraft, after: HazardDraft): boolean {
  return (
    before.shape !== after.shape ||
    before.shore !== after.shore ||
    before.drawKind !== after.drawKind ||
    (before.ringOpen === true) !== (after.ringOpen === true)
  );
}

/** Is there nothing drawn now, where a step back has something? */
export function clearedDrawing(history: DrawingHistory, draft: HazardDraft): boolean {
  const last = history.past.at(-1);
  return (
    last !== undefined &&
    drawnPoints(draft).length === 0 &&
    drawnPoints({ ...draft, ...last }).length > 0
  );
}

/** One more step to take back. What had been taken back is gone: this is a new way on. */
export function remember(history: DrawingHistory, before: HazardDraft): DrawingHistory {
  return { past: [...history.past, drawingOf(before)].slice(-MAX_STEPS), future: [] };
}

/**
 * Whether the map listens once a step is taken: for whatever the drawing still needs, and for more of
 * a line that was being traced. Never for a drawing that's finished, whose next tap would redo it.
 */
function listening(draft: HazardDraft, was: boolean): boolean {
  if (draft.drawKind === 'shore') return drawnPoints(draft).length < 2;
  if (draft.drawKind === 'area') return !isClosedArea(draft);
  if (draft.drawKind === 'line') return was || drawnPoints(draft).length < 2;
  return shapeOf(draft) === null;
}

function put(draft: HazardDraft, drawing: Drawing): HazardDraft {
  const { hazardType, ...drawn } = drawing;
  const fits = (kind: HazardDrawKind | null, type: HazardType | null) =>
    kind !== 'shore' || (type !== null && offersShoreBand(type));
  const together = fits(drawing.drawKind, draft.hazardType) && fits(draft.drawKind, hazardType);
  const typed = together || hazardType === null ? {} : { hazardType, drawnAs: hazardType };
  // One that's back on the map isn't waiting to be.
  const { stretch, ...rest } = draft;
  const waiting =
    drawn.drawKind === 'shore' || stretch === undefined
      ? together
        ? {}
        : leftBehind(draft)
      : { stretch };
  // It was drawn for the kind it was then. Under another, its size goes as it does when one's picked.
  const now = typed.hazardType ?? draft.hazardType ?? draft.drawnAs;
  const shape =
    drawn.shape !== null && hazardType !== null && now != null
      ? sizedFor(drawn.shape, now, hazardType)
      : drawn.shape;
  const next = settle({ ...rest, ...waiting, ...drawn, shape, ...typed });
  return { ...next, placing: listening(next, draft.placing) };
}

/** Is there a step to take back? */
export function canUndo(history: DrawingHistory, draft: HazardDraft): boolean {
  if (history.past.length > 0) return true;
  const going = draft.drawKind === 'line' || (draft.drawKind === 'area' && draft.ringOpen === true);
  return draft.placing && going && drawnPoints(draft).length > 0;
}

/** Is there one to put back? */
export const canRedo = (history: DrawingHistory): boolean => history.future.length > 0;

/**
 * One step back. A drawing come back to after a reload has no steps to take, so the last point goes:
 * it's still the last thing that was done to it.
 */
export function undo(
  history: DrawingHistory,
  draft: HazardDraft,
): { history: DrawingHistory; draft: HazardDraft } {
  if (!canUndo(history, draft)) return { history, draft };
  const before = history.past.at(-1) ?? drawingOf(undoPlacement(draft));
  return {
    history: { past: history.past.slice(0, -1), future: [...history.future, drawingOf(draft)] },
    draft: put(draft, before),
  };
}

/** The last step taken back, put back. */
export function redo(
  history: DrawingHistory,
  draft: HazardDraft,
): { history: DrawingHistory; draft: HazardDraft } {
  const after = history.future.at(-1);
  if (after === undefined) return { history, draft };
  return {
    history: { past: [...history.past, drawingOf(draft)], future: history.future.slice(0, -1) },
    draft: put(draft, after),
  };
}
