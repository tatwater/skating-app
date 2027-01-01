/**
 * **How long an author can move or redraw a hazard they posted**, and what a crossing does when the ridge
 * under it moves or comes off the map.
 *
 * A drawing is the author's to correct while it's only theirs. It stops being that the first time anybody
 * else relies on it: they answered on it, it was joined with another mark, or a moderator ruled on it. Past
 * that, moving it would put their word somewhere they never gave it. The rule is here so the server that
 * enforces it and its tests read one thing; the apps only ask whether to offer it.
 *
 * Nothing here touches when a hazard was seen or how far it has faded (D3): a corrected drawing is the same
 * sighting, no newer than it was.
 */

import type { Geometry, MultiPolygon, Polygon, Position } from 'geojson';
import { type CrossableHazard, type OnCrossable, onCrossable } from './crossings';
import { distanceToPolygonMeters, haversineMeters, type LatLng } from './geometry';
import { HAZARD_RESHAPE_WINDOW_H, hoursToMs } from './hazardDecay';
import {
  type HazardShape,
  hazardBbox,
  hazardFootprint,
  pointRadiusShape,
  storableShape,
} from './hazardGeometry';
import { hazardOnWater } from './pinPlacement';
import { type HazardType, isPassageMarker } from './types';

/** What the server knows of a hazard that decides whether its drawing can still change. */
export interface ReshapeFacts {
  /** When it was posted, by the server's clock: never when it was seen, which its author can say. */
  postedAt: number;
  /** Off the map: taken back, cleared, hidden, or a crossing past its time or without its ridge. */
  offMap: boolean;
  /** Another skater answered on it, or on a crossing its author marked on it. */
  answered: boolean;
  /** Another skater marked a crossing on it: they got across there, so it was there. */
  crossed: boolean;
  /** Joined with another mark. */
  joined: boolean;
  /** A moderator has ruled on it. */
  moderated: boolean;
  /** More crossings are marked on it than can follow it at once. */
  crowded: boolean;
}

/** Why a hazard's drawing can't change anymore. */
export const RESHAPE_CLOSED = [
  'off_map',
  'moderated',
  'joined',
  'answered',
  'crossed',
  'crowded',
  'time',
] as const;
export type ReshapeClosed = (typeof RESHAPE_CLOSED)[number];

/** When the time to change it runs out, epoch ms. */
export const reshapeUntil = (postedAt: number): number =>
  postedAt + hoursToMs(HAZARD_RESHAPE_WINDOW_H);

/**
 * Why this hazard's drawing can't change now, or `null` while it can. Any one reason is enough. A clock
 * that can't be read is no time left.
 */
export function reshapeClosed(facts: ReshapeFacts, now: number): ReshapeClosed | null {
  if (facts.offMap) return 'off_map';
  if (facts.moderated) return 'moderated';
  if (facts.joined) return 'joined';
  if (facts.answered) return 'answered';
  if (facts.crossed) return 'crossed';
  if (facts.crowded) return 'crowded';
  return now < reshapeUntil(facts.postedAt) ? null : 'time';
}

const windowWords = (hours: number): string =>
  hours === 24 ? 'a day' : hours % 24 === 0 ? `${hours / 24} days` : `${hours} hours`;

/** Said on the card in place of the button, and in a toast when it closed while they were drawing. */
export const RESHAPE_CLOSED_WORDS: Readonly<Record<ReshapeClosed, string>> = {
  off_map: 'This one isn’t on the map anymore, so there’s nothing to move.',
  moderated: 'A moderator has looked at this one, so its shape stays put.',
  joined: 'This one has been joined with another mark here, so its shape stays put.',
  answered: 'Someone else has answered on this one, so its shape stays put.',
  crossed: 'Someone else has marked a crossing on this one, so its shape stays put.',
  crowded: 'There are a lot of crossings marked on this one, so its shape stays put.',
  time: `It’s been up for more than ${windowWords(HAZARD_RESHAPE_WINDOW_H)}, so its shape stays put.`,
};

/**
 * The same, on the spot where someone went through the ice (D503, D563). It's read by the person it
 * happened to, so it says what can't be changed and nothing else, and never who.
 */
export const SPOT_CLOSED_WORDS: Readonly<Record<ReshapeClosed, string>> = {
  off_map: 'This spot isn’t on the map anymore, so there’s nothing to move.',
  moderated: 'A moderator has made a decision on this spot, so it stays where it is.',
  joined: 'This spot has been joined with another mark here, so it stays where it is.',
  answered: 'Someone else has answered on this spot, so it stays where it is.',
  crossed: 'Someone else has marked a crossing on this spot, so it stays where it is.',
  crowded: 'A lot has been marked on this spot, so it stays where it is.',
  time: `This spot has been up for more than ${windowWords(HAZARD_RESHAPE_WINDOW_H)}, so it stays where it is.`,
};

/** The same, on a crossing: one spot, which has nowhere to go and no shape to speak of. */
export const CROSSING_CLOSED_WORDS: Readonly<Record<ReshapeClosed, string>> = {
  off_map: 'This crossing isn’t on the map anymore, so there’s nothing to move.',
  moderated: 'A moderator has looked at this crossing, so it stays where it is.',
  joined: 'This crossing has been joined with another mark here, so it stays where it is.',
  answered: 'Someone else has answered on this crossing, so it stays where it is.',
  crossed: 'Someone else has marked a crossing here too, so this one stays where it is.',
  crowded: 'There are a lot of crossings marked here, so this one stays where it is.',
  time: `This crossing has been up for more than ${windowWords(HAZARD_RESHAPE_WINDOW_H)}, so it stays where it is.`,
};

/**
 * On a ridge held by what was said of the crossing its author marked on it: the ridge itself has no answer,
 * and saying it had one would read as somebody else having seen it.
 */
export const HELD_BY_CROSSING_WORDS: Readonly<Partial<Record<ReshapeClosed, string>>> = {
  moderated:
    'A moderator has looked at the crossing you marked on this one, so neither can be moved now.',
  answered:
    'Someone else has answered on the crossing you marked on this one, so neither can be moved now.',
};

/** Which hazard the reason is about, and what it's a drawing of. */
export interface ClosedFor {
  type: HazardType;
  /** It's where someone went through the ice (D503). */
  spot?: boolean | undefined;
  /** It was the crossing marked on it that was answered or ruled on, not this. */
  onCrossing?: boolean | undefined;
}

/** Why it can't change anymore, in the words for what it is. */
export function closedWords(
  why: ReshapeClosed,
  { type, spot = false, onCrossing = false }: ClosedFor,
): string {
  const held = onCrossing ? HELD_BY_CROSSING_WORDS[why] : undefined;
  if (held !== undefined) return held;
  if (spot) return SPOT_CLOSED_WORDS[why];
  return (isPassageMarker(type) ? CROSSING_CLOSED_WORDS : RESHAPE_CLOSED_WORDS)[why];
}

/** The no to redrawing a spot where someone went through as anything but the same spot, moved. */
export const SPOT_MOVES_ONLY_WORDS = 'Only where the spot is can change here.';

/** Who's reading the line about a move: the one who made it reads it as theirs. */
export interface MovedLineFor {
  /** It's the reader's own hazard. */
  own: boolean;
  /** It's where someone went through the ice (D503). */
  accident: boolean;
}

/**
 * *Moved by the person who reported it, 2 hours ago* (D565): that a hazard isn't where it was first put, or
 * isn't drawn as it was; `null` for one nobody has touched. It says where the mark went and nothing about the
 * ice: no word of seeing, confirming or checking, so it can't be read as a sighting (D3). A move is the news
 * where there's been one, whatever was redrawn in place after it. `ago` is the reader's own clock words.
 */
export function movedLine(
  at: { movedAt?: number | undefined; redrawnAt?: number | undefined },
  { own, accident }: MovedLineFor,
  ago: (ms: number) => string,
): string | null {
  const by = own ? 'you' : 'the person who reported it';
  if (at.movedAt !== undefined)
    return `${accident ? 'Spot moved' : 'Moved'} by ${by}, ${ago(at.movedAt)}`;
  return at.redrawnAt === undefined ? null : `Redrawn by ${by}, ${ago(at.redrawnAt)}`;
}

/** Somebody saved another drawing of it since this one was opened: the author, on another screen. */
export const RESHAPE_OVERTAKEN_WORDS =
  'You changed this one somewhere else since you opened it here. Open it again to see how it stands.';

/** What a refusal to change a drawing carries: `closed` won't open again, `overtaken` can be reopened. */
export const RESHAPE_REFUSAL_CODES = ['reshape_closed', 'reshape_overtaken'] as const;
export type ReshapeRefusalCode = (typeof RESHAPE_REFUSAL_CODES)[number];

/** Was the server's no about the hazard itself, so that no other drawing would be taken either? */
export function reshapeEnded(error: unknown): boolean {
  const code = (error as { data?: { code?: unknown } } | null | undefined)?.data?.code;
  return (RESHAPE_REFUSAL_CODES as readonly unknown[]).includes(code);
}

/**
 * How far from a ridge a crossing can stand and still be that ridge's, meters: about what a ridge drawn
 * by eye is out by. Further off, it's across something else.
 */
export const CROSSING_REACH_M = 100;

/** Said to someone marking a crossing on a ridge that has come off the map under them. */
export const CROSSING_RIDGE_GONE_WORDS =
  'What you’re marking a crossing on has come off the map. If it’s still there, mark it again first, then the crossing.';

/** Said to someone answering on a crossing that's off the map with its ridge. */
export const CROSSING_NO_ANSWER_WORDS =
  'What this crossing was marked on has come off the map, so the crossing has too. There’s nothing to answer on here now.';

/** A crossing was marked on this, or moved, since the editor said what would become of them. */
export const CROSSINGS_CHANGED_WORDS =
  'A crossing you marked on this has changed since you opened it here. Have a look at what happens to it, then save again.';

/** Nearer than this is the same place, meters: what's left of working a place out twice, and no more. */
export const SAME_PLACE_M = 0.5;

/** How many of an author's own crossings can follow their ridge in one save. */
export const CROSSINGS_FOLLOWED = 25;

/**
 * Which of these drawings a crossing marked here is a crossing of, and the nearest place on it; `null` where
 * it's too far off to be on any. The one rule for it: the editor asks it of a lake's ridges, and the server of
 * the one a crossing was marked on. A ridge others have been folded into is drawn as all of them, so it's
 * asked with a drawing for each.
 */
export const crossingOnto = (
  mark: LatLng,
  drawings: readonly CrossableHazard[],
): OnCrossable | null => onCrossable(mark, drawings, CROSSING_REACH_M);

/** Where a crossing stands, and how far out it's marked. */
export interface CrossingMark extends LatLng {
  radiusMeters: number;
}

/** What a crossing does when its ridge is redrawn. */
export type CrossingGoes =
  /** Still on it: only the ridge's width changed, or a far end of it. */
  | { how: 'stays' }
  /** To the nearest place on the new line, as big as it was. */
  | { how: 'along'; shape: HazardShape }
  /** Off the map: the line went too far off, or the nearest place on it is on land. */
  | { how: 'off'; why: 'far' | 'ashore' };

/**
 * What becomes of a crossing its author marked on this ridge, once the ridge is drawn like this. The form
 * says it before the save and the save does it, both by this one rule: nothing comes off the map that they
 * were told would go along. Until the lake's outline is here (`null`) nothing is said to be ashore.
 */
export function crossingAfter(
  mark: CrossingMark,
  ridge: { type: HazardType; shape: HazardShape },
  outline: Polygon | MultiPolygon | null,
): CrossingGoes {
  const shape = storableShape(ridge.shape) ?? ridge.shape;
  const drawing = {
    id: '',
    type: ridge.type,
    shape: { ...shape, geometry: shape.geometry as Geometry },
  };
  const at = crossingOnto(mark, [drawing])?.at;
  if (at === undefined) return { how: 'off', why: 'far' };
  if (haversineMeters(mark, at) < SAME_PLACE_M) return { how: 'stays' };
  const spot = pointRadiusShape(at, mark.radiusMeters);
  const held = outline === null ? spot : hazardOnWater(spot, outline);
  return held === null ? { how: 'off', why: 'ashore' } : { how: 'along', shape: held };
}

/** The middle of the ground a drawing covers: where it is, when it's said as one place. */
export function middleOfDrawing(shape: HazardShape): LatLng {
  if (shape.geometry.type === 'Point') {
    const [lng = 0, lat = 0] = shape.geometry.coordinates as Position;
    return { lat, lng };
  }
  const { minLat, maxLat, minLng, maxLng } = hazardBbox(shape);
  return { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };
}

/**
 * Points moved together, each as far on the ground as `from` is to `to`: a degree of longitude is shorter
 * further north, so carrying the degrees over would squeeze a shape as it went.
 */
export function carried(points: readonly LatLng[], from: LatLng, to: LatLng): LatLng[] {
  const cos = (lat: number) => Math.cos((lat * Math.PI) / 180);
  const stretch = cos(from.lat) / cos(to.lat);
  return points.map((p) => ({
    lat: to.lat + (p.lat - from.lat),
    lng: to.lng + (p.lng - from.lng) * stretch,
  }));
}

const isPosition = (value: unknown): value is Position =>
  Array.isArray(value) && typeof value[0] === 'number';

/** Every position of a drawing, however its kind nests them. */
export const positionsOf = (coordinates: unknown): LatLng[] =>
  isPosition(coordinates)
    ? [{ lat: coordinates[1] as number, lng: coordinates[0] as number }]
    : (coordinates as unknown[]).flatMap(positionsOf);

/** A drawing carried whole to where its middle is `to`: the same shape and size, somewhere else. */
export function carriedTo(shape: HazardShape, to: LatLng): HazardShape {
  const all = carried(positionsOf(shape.geometry.coordinates), middleOfDrawing(shape), to);
  let next = 0;
  const put = (value: unknown): unknown => {
    if (!isPosition(value)) return (value as unknown[]).map(put);
    const { lat, lng } = all[next++] as LatLng;
    return [lng, lat];
  };
  const coordinates = put(shape.geometry.coordinates);
  return { ...shape, geometry: { ...shape.geometry, coordinates } as HazardShape['geometry'] };
}

/** Is this the same drawing as before, somewhere else: as big, as wide, and no point of it out of place? */
export function onlyCarried(was: HazardShape, now: HazardShape): boolean {
  if (
    was.geometryKind !== now.geometryKind ||
    was.geometry.type !== now.geometry.type ||
    was.radiusMeters !== now.radiusMeters ||
    was.bufferMeters !== now.bufferMeters
  )
    return false;
  const [before, after] = [was, now].map((shape) => positionsOf(shape.geometry.coordinates));
  const [from, to] = [before?.[0], after?.[0]];
  if (!before || !after || !from || !to || before.length !== after.length) return false;
  return carried(before, from, to).every(
    (at, i) => haversineMeters(at, after[i] as LatLng) < SAME_PLACE_M,
  );
}

/** How many places along a drawing are asked whether they're on the other. */
const KEPT_SAMPLES = 48;

/**
 * Places evenly along a drawing: a spot's own, or along a line or an outline. Never its corners, which
 * bunch where it bends: a line of two corners turned round the first of them would still be half where it was.
 */
function placesAlong({ geometry }: HazardShape): LatLng[] {
  const lines: LatLng[][] = [];
  const gather = (value: unknown): void => {
    if (Array.isArray(value) && isPosition(value[0])) lines.push(positionsOf(value));
    else if (Array.isArray(value) && !isPosition(value)) value.forEach(gather);
  };
  gather(geometry.coordinates);
  const legs = lines
    .flatMap((line) =>
      line.slice(1).map((to, i) => {
        const from = line[i] as LatLng;
        return { from, to, long: haversineMeters(from, to) };
      }),
    )
    .filter((leg) => leg.long > 0);
  const whole = legs.reduce((sum, leg) => sum + leg.long, 0);
  if (whole === 0) return positionsOf(geometry.coordinates).slice(0, 1);
  const places: LatLng[] = [];
  let passed = 0;
  for (const { from, to, long } of legs) {
    // The middle of each of as many equal stretches.
    while (places.length < KEPT_SAMPLES) {
      const share = (((places.length + 0.5) * whole) / KEPT_SAMPLES - passed) / long;
      if (share > 1) break;
      places.push({
        lat: from.lat + (to.lat - from.lat) * share,
        lng: from.lng + (to.lng - from.lng) * share,
      });
    }
    passed += long;
  }
  return places;
}

/** How much of one drawing is on the ground the other covers, 0 to 1. */
function shareOn(drawn: HazardShape, other: HazardShape): number {
  const ground = hazardFootprint(other);
  const places = placesAlong(drawn);
  return (
    places.filter((at) => distanceToPolygonMeters(at, ground) < SAME_PLACE_M).length / places.length
  );
}

/**
 * **Did this edit put a hazard somewhere else, or draw it again where it was?** The one rule, for the line on
 * its page and for the words an answer left on it.
 *
 * - *Moved*: a spot whose middle went anywhere, any drawing carried whole, and one drawn again on other ice.
 * - *Redrawn*: its size, its width, how far it comes out from shore, or its corners changed, and at least half
 *   of what was drawn, or of what's drawn now, is on the other. Growing or shrinking a stretch shifts the
 *   middle of it, and that alone was once called a move.
 */
export function movedPlace(was: HazardShape, now: HazardShape): boolean {
  const middles = () => haversineMeters(middleOfDrawing(was), middleOfDrawing(now)) >= SAME_PLACE_M;
  if (was.geometry.type === 'Point' && now.geometry.type === 'Point') return middles();
  if (onlyCarried(was, now)) return middles();
  return shareOn(was, now) < 0.5 && shareOn(now, was) < 0.5;
}

/** Two drawings of a hazard: the same one, position for position? */
export function sameDrawing(a: HazardShape, b: HazardShape): boolean {
  return (
    a.geometryKind === b.geometryKind &&
    a.radiusMeters === b.radiusMeters &&
    a.bufferMeters === b.bufferMeters &&
    a.geometry.type === b.geometry.type &&
    JSON.stringify(a.geometry.coordinates) === JSON.stringify(b.geometry.coordinates)
  );
}
