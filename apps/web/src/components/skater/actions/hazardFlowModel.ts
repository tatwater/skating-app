import {
  aboutLength,
  aboutShort,
  CROSSING_TOO_OLD_MESSAGE,
  deriveShoreBand,
  draftForType,
  draftPlacementCount,
  draftToShape,
  HAZARD_BUFFER_STEPS_M,
  HAZARD_DEFAULT_BUFFER_M,
  HAZARD_DEFAULT_RADIUS_M,
  HAZARD_MAX_VERTICES,
  HAZARD_OFF_WATER_WORDS,
  type HazardAuthorableKind,
  type HazardShape,
  type HazardDraft as HazardShapeDraft,
  type HazardType,
  HEIGHT_UNIT,
  hazardOnWater,
  hazardTypeLabel,
  isPassageExpired,
  isPassageMarker,
  type LatLng,
  offersShoreBand,
  pathMeters,
  pointInPolygon,
  resizeDraft as resizeShapeDraft,
  retypeDraft,
  SHORE_BAND_DEFAULT_HALF_WIDTH_M,
  SHORE_BAND_TYPES,
  shoreBandDraft,
  shorePointNear,
  shoreStretchOf,
  spotOnWater,
  stepSize,
  switchDraftKind,
  type Units,
  undoDraftPlacement,
  widestMeters,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';

import type {
  HazardDraft,
  HazardDrawKind,
  HazardFlowStep,
  ShorePick,
} from '@/stores/hazardDraftStore';
import { EMPTY_HAZARD_DRAFT } from '@/stores/hazardDraftStore';

import type { MapMode } from '../map/mapSpec';

/**
 * The hazard flow's rules (boards 3.1–3.8), pure — so the order of the screen, what a click on the
 * map does and when Post wakes up are testable without Convex, React or WebGL. The geometry is
 * `@skating/core`'s draft state machine (shared with mobile); this module only adds the web flow's
 * four ways to draw and the shore pick around it.
 *
 * Nothing here judges the ice (D3): the flow records what a person saw and where, and every size is
 * "about" — an estimate, never a survey.
 */

export type BodyPolygon = Polygon | MultiPolygon;

/** The "Draw it as" chips, in the order they cost effort. Shore is offered only where it fits. */
export const DRAW_KIND_LABELS: Readonly<Record<HazardDrawKind, string>> = {
  spot: 'A spot',
  line: 'A line',
  area: 'An area',
  shore: 'Along the shore',
};

/** The shore chip's tooltip: what the mode does, so the chip can stay two words. */
export const SHORE_TIP = shoreTip('click');

/** What this pointer does to the map: a finger is never told to click. */
export type Press = 'click' | 'tap';

/** What *Along the shore* does: the chip's tooltip, and on a finger the line under the chips. */
export function shoreTip(press: Press): string {
  return `Follows the lake’s own outline between two ${press}s — no tracing.`;
}

/** What the shore toggle takes, once it's pressed. */
export function shoreFlipTip(shore: ShorePick, press: Press): string {
  return shore.theOtherWay
    ? `Takes the shorter stretch of shore between your two ${press}s`
    : `Takes the longer way round the lake between your two ${press}s`;
}

const KIND_FOR_DRAW: Readonly<Record<Exclude<HazardDrawKind, 'shore'>, HazardAuthorableKind>> = {
  spot: 'point_radius',
  line: 'line',
  area: 'polygon',
};

/** The chip a core draft corresponds to. */
export function drawKindOf(shape: HazardShapeDraft): Exclude<HazardDrawKind, 'shore'> {
  return shape.geometryKind === 'point_radius'
    ? 'spot'
    : shape.geometryKind === 'line'
      ? 'line'
      : 'area';
}

/** Which chips this type offers: shore only for the two shore-shaped types (A05b Decision 1). */
export function drawKindsFor(type: HazardType | null): HazardDrawKind[] {
  const kinds: HazardDrawKind[] = ['spot', 'line', 'area'];
  if (type !== null && offersShoreBand(type)) kinds.push('shore');
  return kinds;
}

/** A fresh flow on a lake. */
export function startDraft(
  waterBodyId: string,
  stackedInReport: boolean,
): HazardDraft & { waterBodyId: string } {
  return {
    ...EMPTY_HAZARD_DRAFT,
    draftId: crypto.randomUUID(),
    startedAt: Date.now(),
    waterBodyId,
    stackedInReport,
  };
}

/** A stored drawing as core's draft, or `null` for one no way of drawing makes: more than one ring. */
function shapeDraftOf(type: HazardType, drawn: HazardShape): HazardShapeDraft | null {
  const { geometry } = drawn;
  const toLatLng = ([lng, lat]: readonly number[]): LatLng => ({
    lat: lat as number,
    lng: lng as number,
  });
  const bufferMeters = drawn.bufferMeters ?? HAZARD_DEFAULT_BUFFER_M[type];
  if (geometry.type === 'Point')
    return {
      geometryKind: 'point_radius',
      coord: toLatLng(geometry.coordinates),
      radiusMeters: drawn.radiusMeters ?? HAZARD_DEFAULT_RADIUS_M[type],
    };
  if (geometry.type === 'LineString')
    return {
      geometryKind: 'line',
      vertices: geometry.coordinates.map(toLatLng),
      bufferMeters,
    };
  const [ring, ...others] =
    geometry.type === 'Polygon' ? geometry.coordinates : geometry.coordinates.flat();
  if (ring === undefined || others.length > 0) return null;
  // Its first corner is there again to close it.
  return {
    geometryKind: 'polygon',
    vertices: ring.slice(0, -1).map(toLatLng),
    bufferMeters,
  };
}

/**
 * A hazard that's up already, opened to be changed: its drawing with its points in hand and the map not
 * listening, so the first tap changes nothing. One that can't be taken up that way starts with nothing
 * drawn; {@link couldLoad} says which it was.
 */
export function draftOfHazard(
  waterBodyId: string,
  type: HazardType,
  drawn: HazardShape,
): HazardDraft {
  const blank = chooseType(startDraft(waterBodyId, false), type);
  const shape = shapeDraftOf(type, drawn);
  return shape === null
    ? chooseDrawKind(blank, 'area')
    : settle({ ...blank, shape, drawKind: drawKindOf(shape), placing: false });
}

/**
 * An area that's a stretch of its lake's shore, taken up as one: its two ends to drag, and how far out it
 * goes. What's drawn is left exactly as it is until one of them is changed. Anything else is as it was.
 *
 * One from before a stretch went only as far out as its form said is drawn past that: it opens at the next
 * step up, or as far out as it goes where that's past them all, so changing it never brings it in (D3).
 */
export function asStretch(draft: HazardDraft, polygon: BodyPolygon | null): HazardDraft {
  const { hazardType, shape } = draft;
  if (polygon === null || hazardType === null || !offersShoreBand(hazardType)) return draft;
  if (!isClosedArea(draft) || shape?.geometryKind !== 'polygon') return draft;
  const stretch = shoreStretchOf(polygon, shape.vertices);
  if (stretch === null) return draft;
  const { ends, halfWidthMeters, theOtherWay, arcLengthMeters } = stretch;
  const out = halfWidthMeters + shape.bufferMeters;
  return settle({
    ...draft,
    drawKind: 'shore',
    shore: {
      taps: [...ends],
      halfWidthMeters: HAZARD_BUFFER_STEPS_M.find((step) => step >= out) ?? out,
      theOtherWay,
      refusal: null,
      arcLengthMeters,
    },
  });
}

/** Can this drawing be changed piece by piece, or only drawn again? */
export const couldLoad = (type: HazardType, drawn: HazardShape): boolean =>
  shapeDraftOf(type, drawn) !== null;

/** More points than this and their handles are on top of each other: a stretch of shore, mostly. */
export const HANDLED_POINTS = 60;

/** A finished drawing with too many points to take hold of one by one. It can still be moved whole. */
export function isDense(draft: HazardDraft): boolean {
  return (
    !draft.placing &&
    (draft.drawKind === 'line' || draft.drawKind === 'area') &&
    drawnPoints(draft).length > HANDLED_POINTS
  );
}

/** The storable shape, or `null` while the draft can't post yet: core's definition, the server's too. */
export function shapeOf(draft: HazardDraft): HazardShape | null {
  return draft.shape === null ? null : draftToShape(draft.shape);
}

/**
 * The shape as it will be filed, on its lake (D508): `null` too when it's drawn wholly off it. Until
 * the outline is here it's taken as drawn, and the server, which has it, answers.
 */
export function shapeOnLake(draft: HazardDraft, polygon: BodyPolygon | null): HazardShape | null {
  const shape = shapeOf(draft);
  return shape === null || polygon === null ? shape : hazardOnWater(shape, polygon);
}

/** Is it drawn, and none of it on the lake? */
export function isOffLake(draft: HazardDraft, polygon: BodyPolygon | null): boolean {
  return shapeOf(draft) !== null && shapeOnLake(draft, polygon) === null;
}

/**
 * Would throwing this draft away lose something? A place on the map, a photo or a word. Not the type
 * by itself: that's one press to pick again.
 */
export function hasWork(draft: HazardDraft): boolean {
  return (
    (draft.shape !== null && draftPlacementCount(draft.shape) > 0) ||
    (draft.shore?.taps.length ?? 0) > 0 ||
    draft.stretch !== undefined ||
    draft.note.trim() !== '' ||
    draft.photoCount > 0
  );
}

/**
 * The points this drawing has put down, in order: a spot's middle, a line's points, an area's corners,
 * the shore's two ends. Never what another way of drawing left behind, which is no corner of an area
 * until the area is started.
 */
export function drawnPoints(draft: HazardDraft): readonly LatLng[] {
  const { shape } = draft;
  if (shape === null) return [];
  if (draft.drawKind === 'shore') return draft.shore?.taps ?? [];
  if (shape.geometryKind === 'point_radius') return shape.coord === null ? [] : [shape.coord];
  if (draft.drawKind === 'area' && !draft.ringOpen && !isClosedArea(draft)) return [];
  return shape.vertices;
}

/** An area whose last side is drawn: nothing more is tapped, and its corners are there to move. */
export function isClosedArea(draft: HazardDraft): boolean {
  return (
    draft.drawKind === 'area' &&
    !draft.ringOpen &&
    draft.shape !== null &&
    draftPlacementCount(draft.shape) >= 3
  );
}

/** Closed, and still no area: its sides cross, or its corners lie along a line. */
function isBrokenArea(draft: HazardDraft): boolean {
  return (
    draft.drawKind === 'area' &&
    draft.shape !== null &&
    draftPlacementCount(draft.shape) >= 3 &&
    shapeOf(draft) === null
  );
}

/** Where the screen stands: picked a type? placed it? (`confirm` is raised only by Post.) */
export function stepOf(draft: HazardDraft): HazardFlowStep {
  if (draft.nearbyHazardId !== null) return 'confirm';
  if (draft.hazardType === null) return 'what';
  return shapeOf(draft) === null ? 'where' : 'details';
}

/** The draft with its step brought up to date, after any change to what's drawn. */
export function settle(draft: HazardDraft): HazardDraft {
  return { ...draft, step: stepOf(draft) };
}

function emptyShore(): ShorePick {
  return {
    taps: [],
    halfWidthMeters: SHORE_BAND_DEFAULT_HALF_WIDTH_M,
    theOtherWay: false,
    refusal: null,
    arcLengthMeters: null,
  };
}

/** Is a stretch of shore drawn? One end picked, or one that was refused, isn't one yet. */
const hasStretch = ({ drawKind, shape }: HazardDraft): boolean =>
  drawKind === 'shore' && shape !== null && draftPlacementCount(shape) > 0;

/** The stretch of shore drawn here, to put by for a kind that isn't drawn along one. */
export const leftBehind = (draft: HazardDraft): Pick<HazardDraft, 'stretch'> =>
  hasStretch(draft) && draft.shape !== null && draft.shore !== null
    ? { stretch: { shape: draft.shape, shore: draft.shore } }
    : {};

/**
 * What you saw (3.1). Picking another kind keeps whatever was drawn, however it was drawn (core's
 * `retypeDraft`): what it is has changed, and not where. Nothing placed yet ⇒ the map starts listening
 * at once.
 *
 * Except a stretch of shore, which only goes with the kinds that are drawn along one: a ridge or a crossing
 * must never come out the shape of a shoreline. It's put by, for such a kind to be picked again, and
 * {@link stretchLine} says so.
 */
export function chooseType(draft: HazardDraft, type: HazardType): HazardDraft {
  const typed = {
    ...draft,
    hazardType: type,
    drawnAs: type,
    // Matching is per type family, so a "different hazard" answer doesn't carry across a retype.
    nearbyHazardId: null,
    dismissedDuplicateOf: null,
  };
  const alongShore = offersShoreBand(type);
  if (draft.drawKind === 'shore' && draft.shore !== null && alongShore)
    return settle({ ...typed, placing: draft.shore.taps.length < 2 });
  const none = draft.shape === null || draftPlacementCount(draft.shape) === 0;
  if (alongShore && none && draft.stretch !== undefined) {
    const { stretch, ...rest } = typed;
    return settle({ ...rest, ...stretch, drawKind: 'shore', ringOpen: false, placing: false });
  }
  const shape =
    draft.shape === null || draft.drawKind === 'shore'
      ? draftForType(type)
      : retypeDraft(draft.shape, type, draft.drawnAs);
  const next = {
    ...typed,
    shape,
    drawKind: drawKindOf(shape),
    shore: null,
    ringOpen: draft.ringOpen === true && shape.geometryKind === 'polygon',
    ...leftBehind(draft),
  };
  // Half drawn, it's carried on with. A finished area has nothing left to tap.
  return settle({ ...next, placing: shapeOf(next) === null && !isClosedArea(next) });
}

/** The kinds drawn along the shore, in a sentence. */
const SHORE_KINDS = SHORE_BAND_TYPES.map((type) =>
  hazardTypeLabel(type).split(' / ')[0]?.toLowerCase(),
).join(' or ');

/**
 * That a stretch of shore doesn't go with every kind: said while another's being picked, and once one has
 * been that it was left behind for, with how to have it back. `null` when none's at stake.
 */
export function stretchLine(draft: HazardDraft, undoable: boolean): string | null {
  const { hazardType, stretch } = draft;
  if (hazardType === null)
    return hasStretch(draft)
      ? `The stretch of shore you drew only goes with ${SHORE_KINDS}. For anything else you’ll mark where it is again.`
      : null;
  if (stretch === undefined || offersShoreBand(hazardType)) return null;
  if (draft.shape !== null && draftPlacementCount(draft.shape) > 0) return null;
  return `This kind isn’t drawn along the shore, so the stretch you drew was left out. ${
    undoable ? 'Undo brings it back.' : `Pick ${SHORE_KINDS} to have it back.`
  }`;
}

/**
 * The × on the chosen type (3.2–3.7): back to every type, the map stops listening. What was placed
 * stays, so picking the right type is one click, not a redraw.
 */
export function clearType(draft: HazardDraft): HazardDraft {
  return settle({
    ...draft,
    hazardType: null,
    placing: false,
    nearbyHazardId: null,
    dismissedDuplicateOf: null,
  });
}

/**
 * A "Draw it as" chip (3.2–3.6) — a click, which is also how a sub-mode is left. The chip already
 * on re-arms the map ("Move on map", "Keep tracing"); another chip switches primitive without losing
 * the work (core's `switchDraftKind`). Shore starts a fresh pick: two clicks near the shore. An area
 * already closed has nothing left to tap, so the map isn't re-armed for one: its corners are there to
 * move, except where they make no area, or there are too many to take hold of, and it's drawn again.
 */
export function chooseDrawKind(draft: HazardDraft, kind: HazardDrawKind): HazardDraft {
  const type = draft.hazardType;
  if (type === null) return draft;
  if (kind === 'shore') {
    if (!offersShoreBand(type)) return draft;
    return settle({
      ...draft,
      drawKind: 'shore',
      shore: emptyShore(),
      shape: shoreBandDraft([]),
      ringOpen: false,
      placing: true,
    });
  }
  if (draft.drawKind === kind && draft.shape !== null) {
    if (draft.placing) return draft;
    return settle(listen(redrawBroken(draft)));
  }
  const from =
    draft.shape === null || draft.drawKind === 'shore' ? draftForType(type) : draft.shape;
  const shape = switchDraftKind(from, KIND_FOR_DRAW[kind], type);
  return settle(listen({ ...draft, drawKind: kind, shape, shore: null, ringOpen: false }));
}

/** The map takes the next tap, unless there's nothing left to tap. */
function listen(draft: HazardDraft): HazardDraft {
  return { ...draft, placing: !isClosedArea(draft) };
}

function redrawBroken(draft: HazardDraft): HazardDraft {
  // A line past sixty points still has an end to carry on from; a closed area has only starting over.
  const again = isBrokenArea(draft) || (isDense(draft) && draft.drawKind === 'area');
  return again && draft.shape !== null && draft.shape.geometryKind !== 'point_radius'
    ? { ...draft, shape: { ...draft.shape, vertices: [] } }
    : draft;
}

/** Leaves the sub-mode by a click (Done). The shape stays as drawn; an open ring closes on itself. */
export function stopPlacing(draft: HazardDraft): HazardDraft {
  return { ...closeRing(draft), placing: false };
}

/** An open ring with corners enough closes on itself. With fewer it stays open, to carry on with. */
function closeRing(draft: HazardDraft): HazardDraft {
  return draft.ringOpen && draft.shape !== null && draftPlacementCount(draft.shape) >= 3
    ? { ...draft, ringOpen: false }
    : draft;
}

/**
 * Re-derives the band from the pick. Refusals are kept on the pick with the shape emptied, so Post
 * can't send a band that was refused — and the width stepper stays live, since narrowing is the way
 * out of the commonest refusal.
 */
export function deriveShore(draft: HazardDraft, polygon: BodyPolygon | null): HazardDraft {
  const shore = draft.shore;
  if (shore === null || draft.hazardType === null || shore.taps.length < 2) return draft;
  const [a, b] = shore.taps as [LatLng, LatLng];
  const result = polygon
    ? deriveShoreBand(polygon, a, b, {
        halfWidthMeters: shore.halfWidthMeters,
        theOtherWay: shore.theOtherWay,
      })
    : ({ ok: false, reason: 'no_boundary' } as const);
  if (!result.ok) {
    return settle({
      ...draft,
      shore: { ...shore, refusal: result.reason, arcLengthMeters: null },
      shape: shoreBandDraft([]),
    });
  }
  return settle({
    ...draft,
    shore: { ...shore, refusal: null, arcLengthMeters: result.band.arcLengthMeters },
    shape: shoreBandDraft(result.band.vertices),
  });
}

/** A shape can hold no more points than this: an area's first is counted again to close it. */
const MAX_POINTS = HAZARD_MAX_VERTICES - 1;

/** Has it as many points as one hazard can hold? */
export function isFull(draft: HazardDraft): boolean {
  return (
    (draft.drawKind === 'line' || draft.drawKind === 'area') &&
    draft.shape !== null &&
    draftPlacementCount(draft.shape) >= MAX_POINTS
  );
}

/** What a person is told of a point past the last one a hazard can hold. */
export const FULL_WORDS = 'That’s as many points as one hazard can hold. Press Done to finish it.';

/**
 * A click on the map while placing. A spot takes the click and the mode ends (a sub-mode is left by
 * a click), unless it's off the lake: then nothing changes, and `HazardFlow` says why; a line and an
 * area append and keep listening until Done, or until the area's first corner is pressed
 * (`closeArea`); the shore takes two clicks, each stood on the shore, then derives and stops.
 */
export function applyMapClick(
  draft: HazardDraft,
  coord: LatLng,
  polygon: BodyPolygon | null,
): HazardDraft {
  if (!draft.placing || draft.shape === null || draft.hazardType === null) return draft;
  if (draft.drawKind === 'shore' && draft.shore) {
    const end = (polygon && shorePointNear(polygon, coord)) || coord;
    const taps = draft.shore.taps.length >= 2 ? [end] : [...draft.shore.taps, end];
    const next = { ...draft, shore: { ...draft.shore, taps, refusal: null } };
    if (taps.length < 2) return next;
    return deriveShore({ ...next, placing: false }, polygon);
  }
  if (draft.shape.geometryKind === 'point_radius') {
    const at = polygon ? spotOnWater(coord, draft.shape.radiusMeters, polygon) : coord;
    if (at === null) return draft;
    return settle({ ...draft, shape: { ...draft.shape, coord: at }, placing: false });
  }
  if (isFull(draft)) return draft;
  if (draft.drawKind === 'area') {
    return settle({
      ...draft,
      ringOpen: true,
      shape: { ...draft.shape, vertices: [...drawnPoints(draft), coord] },
    });
  }
  return settle({
    ...draft,
    shape: { ...draft.shape, vertices: [...draft.shape.vertices, coord] },
  });
}

/**
 * The last point of a line or of an area still open, taken back: the step back for a drawing with no
 * history, one left half done and come back to.
 */
export function undoPlacement(draft: HazardDraft): HazardDraft {
  if (draft.shape === null || draft.drawKind === 'shore') return draft;
  if (draft.drawKind === 'area' && !draft.ringOpen) return draft;
  return settle({ ...draft, shape: undoDraftPlacement(draft.shape) });
}

/** "Long way around" ↔ "Shortest distance" (3.6). */
export function flipShore(draft: HazardDraft, polygon: BodyPolygon | null): HazardDraft {
  if (draft.shore === null) return draft;
  return deriveShore(
    { ...draft, shore: { ...draft.shore, theOtherWay: !draft.shore.theOtherWay } },
    polygon,
  );
}

/** −/+ — the band's half-width while following the shore, else the draft's own size. */
export function resize(draft: HazardDraft, direction: 1 | -1, polygon: BodyPolygon | null) {
  if (draft.drawKind === 'shore' && draft.shore) {
    const halfWidthMeters = stepSize(draft.shore.halfWidthMeters, HAZARD_BUFFER_STEPS_M, direction);
    return deriveShore({ ...draft, shore: { ...draft.shore, halfWidthMeters } }, polygon);
  }
  if (draft.shape === null) return draft;
  return settle({ ...draft, shape: resizeShapeDraft(draft.shape, direction) });
}

// ── Copy ──────────────────────────────────────────────────────────────────────────────────────

/** The shore toggle's words: what the click *does* next (3.6, the founder's call). */
export function shoreToggleLabel(shore: ShorePick): string {
  return shore.theOtherWay ? 'Shortest distance' : 'Long way around';
}

/** How big what's drawn is ("1,200 ft long", "300 ft across at its widest"); `null` with too little. */
export function drawnSize(draft: HazardDraft, units: Units = 'us'): string | null {
  const points = drawnPoints(draft);
  if (draft.drawKind === 'line' && points.length >= 2) {
    return `${aboutLength(pathMeters(points), units)} long`;
  }
  if (draft.drawKind === 'area' && points.length >= 3) {
    return `${aboutLength(widestMeters(points), units)} across at its widest`;
  }
  return null;
}

/** A bay of the lake, as far as saying which one something is in. */
export interface NamedBay {
  name: string;
  polygon: BodyPolygon;
}

/** How finely a drawing is walked to see where it goes: a sixty-fourth of its length at a time. */
const WALK_STEPS = 64;

/** The places along what's drawn, its sides as well as its points; of a spot, its middle. */
function alongDrawing(draft: HazardDraft): LatLng[] {
  const { shape } = draft;
  // A stretch of shore goes the way its band does, which can be the long way between its two ends.
  const band =
    draft.drawKind === 'shore' && shape?.geometryKind === 'polygon' ? shape.vertices : [];
  const points = band.length > 0 ? band : drawnPoints(draft);
  const [first] = points;
  if (first === undefined) return [];
  const path = band.length > 0 || isClosedArea(draft) ? [...points, first] : points;
  const every = pathMeters(path) / WALK_STEPS;
  return path.flatMap((from, i) => {
    const to = path[i + 1];
    if (to === undefined || !(every > 0)) return [from];
    const steps = Math.max(1, Math.ceil(pathMeters([from, to]) / every));
    return Array.from({ length: steps }, (_, k) => ({
      lat: from.lat + (k / steps) * (to.lat - from.lat),
      lng: from.lng + (k / steps) * (to.lng - from.lng),
    }));
  });
}

/**
 * The bay the whole of what's drawn is in, to say back beside it: a hazard put in the wrong bay reads
 * like one in the right one until it's named. `null` for the open lake, or for one that runs out of its
 * bay onto the rest of the water; land it crosses is nobody's. Bays can nest, so it's the smallest:
 * they come largest first.
 */
export function bayOf(
  draft: HazardDraft,
  bays: readonly NamedBay[],
  lake: BodyPolygon | null,
): string | null {
  if (bays.length === 0) return null;
  const along = alongDrawing(draft);
  const within = bays.filter(({ polygon }) => {
    const out = along.filter((p) => !pointInPolygon(p, polygon));
    return out.length < along.length && out.every((p) => lake !== null && !pointInPolygon(p, lake));
  });
  return within.at(-1)?.name ?? null;
}

/** "Where is it?" — what's placed so far, as a description rather than a field. */
export function whereLine(
  draft: HazardDraft,
  press: Press = 'click',
  offLake = false,
  bay: string | null = null,
  /** What a crossing stands on, in a sentence ("pressure ridge"). */
  crossed: string | null = null,
  units: Units = 'us',
): string {
  const shape = draft.shape;
  if (shape === null) return 'Not placed yet.';
  // Not while it's being drawn: a line can start on the bank.
  if (offLake && !draft.placing) return HAZARD_OFF_WATER_WORDS;
  if (draft.drawKind === 'shore' && draft.shore) {
    const { taps, arcLengthMeters } = draft.shore;
    if (arcLengthMeters !== null) {
      return `Following about ${aboutLength(arcLengthMeters, units)} of shoreline${bay ? ` in ${bay}` : ''}.`;
    }
    if (taps.length === 1) return `Now ${press} the other end.`;
    // Why there's no stretch between them is said under the width, which is one way out of it.
    if (taps.length === 2) return 'Both ends are picked.';
    // A finger can't hover the chip for this, so it's said here, while there is a stretch to pick.
    return press === 'tap' ? shoreTip(press) : 'Picking a stretch of shore.';
  }
  const n = drawnPoints(draft).length;
  if (n === 0) return 'Not placed yet.';
  const inBay = bay ? `, in ${bay}` : '';
  if (shape.geometryKind === 'line') {
    return n === 1
      ? 'Traced with 1 point — a line needs at least two.'
      : `About ${drawnSize(draft, units)}, through ${n} points${inBay}.`;
  }
  if (shape.geometryKind === 'polygon') {
    return n < 3
      ? `Drawn with ${n} ${n === 1 ? 'corner' : 'corners'} — an area needs at least three.`
      : `About ${drawnSize(draft, units)}, with ${n} corners${inBay}.`;
  }
  if (crossed) return `Placed on the ${crossed}${inBay}.`;
  return bay ? `Placed in ${bay}.` : 'Placed on the map.';
}

/** A side too short on the screen has no handle in its middle (`DrawingEditor`), and the form can't see which. */
const NO_HANDLE = 'If a side has nothing to drag, zoom in.';

/** What the handles on the map are for, once there's something drawn to change; `null` before. */
export function adjustLine(draft: HazardDraft): string | null {
  if (draft.placing || drawnPoints(draft).length === 0) return null;
  if (isDense(draft))
    return `It has too many points to move one by one. Drag it whole, or ${draft.drawKind === 'line' ? 'keep tracing from its end' : 'draw it again'}.`;
  switch (draft.drawKind) {
    case 'spot':
      return 'Drag it to move it, or its edge to change its size.';
    case 'shore':
      return drawnPoints(draft).length < 2 ? null : 'Drag either end to move it.';
    case 'line':
      return `Drag a point to move it, or the middle of a side to add one. ${NO_HANDLE}`;
    default:
      return `Drag a corner to move it, or the middle of a side to add one. ${NO_HANDLE}`;
  }
}

/** The button that re-arms the map once something is placed (3.7, 3.8). */
export function replaceLabel(draft: HazardDraft): string | null {
  if (draft.shape === null || draft.placing) return null;
  if (draft.drawKind === 'shore') return 'Pick a different stretch';
  const n = draftPlacementCount(draft.shape);
  if (draft.drawKind === 'line') return n === 0 ? 'Trace on map' : 'Keep tracing';
  if (draft.drawKind === 'area') {
    if (isBrokenArea(draft) || isDense(draft)) return 'Draw it again';
    if (isClosedArea(draft)) return null;
    return drawnPoints(draft).length === 0 ? 'Draw on map' : 'Keep drawing';
  }
  return n === 0 ? 'Place on map' : 'Move on map';
}

export interface SizeCopy {
  question: string;
  value: string;
  tip: string;
  narrower: string;
  wider: string;
  /** Said once a step can't take it any further, and which step that is. */
  end: { at: 1 | -1; words: string } | null;
}

/** The size a step changes. */
const sizeOf = (draft: HazardDraft): number | undefined =>
  draft.drawKind === 'shore' && draft.shore
    ? draft.shore.halfWidthMeters
    : draft.shape?.geometryKind === 'point_radius'
      ? draft.shape.radiusMeters
      : draft.shape?.bufferMeters;

/** The end of the ladder it's at, if it is: asked of the step itself, so the two can't disagree. */
function endOf(draft: HazardDraft, least: string, most: string): SizeCopy['end'] {
  const stuck = (direction: 1 | -1) => sizeOf(resize(draft, direction, null)) === sizeOf(draft);
  if (stuck(-1)) return { at: -1, words: `That’s the ${least} it goes.` };
  return stuck(1) ? { at: 1, words: `That’s the ${most} it goes.` } : null;
}

/** The size stepper's words (3.7). The explanation is a tooltip, not a standing paragraph. */
export function sizeCopy(draft: HazardDraft, units: Units = 'us'): SizeCopy | null {
  const shape = draft.shape;
  // Always the short unit: these are all a few steps across.
  const near = (meters: number) => `${aboutShort(meters, units)} ${HEIGHT_UNIT[units]}`;
  if (shape === null || draft.hazardType === null) return null;
  if (draft.drawKind === 'shore' && draft.shore) {
    return {
      question: 'How far out from shore?',
      value: `about ${near(draft.shore.halfWidthMeters)} out from the shoreline`,
      tip: 'An estimate is fine — the band shows roughly how far out the ice is affected, not an exact edge. The part that falls on land is trimmed off.',
      narrower: 'Narrower',
      wider: 'Wider',
      end: endOf(draft, 'narrowest', 'widest'),
    };
  }
  if (shape.geometryKind === 'line') {
    return {
      question: 'Roughly how wide?',
      value: `about ${near(shape.bufferMeters)} to either side of the line`,
      tip: 'An estimate is fine — the band shows roughly how far the hazard reaches, not an exact edge. A folded pressure ridge is far wider than a hairline crack.',
      narrower: 'Narrower',
      wider: 'Wider',
      end: endOf(draft, 'narrowest', 'widest'),
    };
  }
  return {
    question: 'Roughly how big?',
    value:
      shape.geometryKind !== 'polygon'
        ? `about ${near(shape.radiusMeters * 2)} across`
        : shape.bufferMeters > 0
          ? `about ${near(shape.bufferMeters)} of give around the edge`
          : // A stretch of shore, opened again: its own width is all of it.
            'just what’s drawn',
    tip: 'An estimate is fine — the marker is drawn as an approximate area, not an exact edge.',
    narrower: 'Smaller',
    wider: 'Bigger',
    end: endOf(draft, 'smallest', 'biggest'),
  };
}

/** What Post says: the kind it would put on the map, so a wrong pick is read before it goes. */
export function postLabel(draft: HazardDraft): string {
  return draft.hazardType === null
    ? 'Post hazard'
    : `Post ${hazardTypeLabel(draft.hazardType).toLowerCase()}`;
}

/** The nudge's other answer, in Post's own words: it says that pressing it publishes, and what. */
export function postDistinctLabel(draft: HazardDraft): string {
  const label = postLabel(draft);
  return `It’s a different one: ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
}

/** The nudge taken down, unanswered: what was asked about has changed, or they went back to it. */
export function dropNudge(draft: HazardDraft): HazardDraft {
  return settle({ ...draft, nearbyHazardId: null });
}

/** A crossing from a skate longer ago than a crossing stays on the map (D64) would never be seen. */
export const CROSSING_TOO_OLD = CROSSING_TOO_OLD_MESSAGE.replace(/\.$/, '');

/** Is this a crossing the map would drop as it's posted? Nothing else leaves the map with time (D64). */
export function isCrossingTooOld(
  draft: HazardDraft,
  seenAt: number | undefined,
  now: number,
): boolean {
  return (
    draft.hazardType !== null &&
    seenAt !== undefined &&
    isPassageExpired(draft.hazardType, seenAt, now)
  );
}

/** Why an area that closed is still no area, and the ways to put it right. */
const BROKEN_AREA =
  'That doesn’t make an area: its sides cross, or its corners are in a line. Drag a corner to fix it, or draw it again';

/** Why Post is asleep, as its tooltip; `null` when it can go. */
export function postBlocker(
  draft: HazardDraft,
  offLake = false,
  crossingTooOld = false,
  seen: 'too_old' | 'in_future' | null = null,
): string | null {
  // Another kind may be on its way to what's already drawn.
  if (draft.hazardType === null)
    return shapeOf(draft) === null
      ? 'Pick what you saw, then place it on the map'
      : 'Pick what you saw';
  if (seen === 'in_future') return 'That time hasn’t come yet. Check when you saw it';
  if (seen === 'too_old') return 'Hazards can be posted up to a week after you saw them';
  if (crossingTooOld) return CROSSING_TOO_OLD;
  if (isBrokenArea(draft)) return BROKEN_AREA;
  if (shapeOf(draft) === null) return 'Place it on the map first';
  if (offLake) return HAZARD_OFF_WATER_WORDS;
  return null;
}

/**
 * The map's mode bar while it's the input (3.2–3.6): the mode's name, what to do next, and where
 * the drawing stands. `null` when the map isn't listening.
 */
export function mapModeFor(draft: HazardDraft, press: Press = 'click'): MapMode | null {
  const mode = placingMode(draft, press === 'tap' ? 'Tap' : 'Click');
  // The bar's exit puts the drawing down and keeps it, so it says what the flow's own button says.
  return mode === null ? null : { ...mode, exitLabel: 'Done' };
}

function placingMode(draft: HazardDraft, does: 'Click' | 'Tap'): MapMode | null {
  if (!draft.placing || draft.shape === null || draft.hazardType === null) return null;
  const n = draftPlacementCount(draft.shape);
  switch (draft.drawKind) {
    case 'shore': {
      const one = (draft.shore?.taps.length ?? 0) === 1;
      return {
        mode: 'Along the shore',
        line: one ? `${does} the other end` : `${does} one end of the stretch`,
        step: one ? '1 of 2' : '0 of 2',
      };
    }
    case 'line':
      return {
        mode: 'Tracing a line',
        line: `${does} along it, then Done`,
        step: `${n} ${n === 1 ? 'point' : 'points'}`,
      };
    case 'area': {
      const corners = drawnPoints(draft).length;
      return {
        mode: 'Drawing an area',
        line:
          corners >= 3
            ? `${does} the next corner, or the first one to close it`
            : `${does} each corner, then Done`,
        ...(corners > 0 ? { step: `${corners} ${corners === 1 ? 'corner' : 'corners'}` } : {}),
      };
    }
    default:
      return isPassageMarker(draft.hazardType)
        ? { mode: 'Placing a crossing', line: `${does} where someone got across` }
        : { mode: 'Placing a spot', line: `${does} where it is` };
  }
}
