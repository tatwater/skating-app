/**
 * The pin a sighting implies (D210). A skater who saw open water or skim ice on part of the lake
 * they did not skate has reported a hazard there, whichever control they used to say it: the
 * sighting is the reader's line (*Open water, south end*), and the hazard is the map pin that
 * decays, clusters and warns — the safety object (D3). So a located `open` / `skim` sighting
 * derives an `open_water` / `thin_ice` hazard at report create, on the server, for every client.
 *
 * The shape is the place the author named, never a spot they did not: a compass wedge or the
 * middle is that part of the outline (the same wedge the sheet highlights, `sectorPolygons`), a
 * bay is the bay (and a wedge within a bay, the bay's wedge), a tapped point is its circle. Drawn
 * large on purpose — under-drawing a hazard is the dangerous direction of error
 * (`HAZARD_DEFAULT_RADIUS_M`). A sighting that names no shape derives nothing: the whole lake
 * "still open" is the lake's state, not a spot; `near_shore` is a band around every shore; an
 * extent alone has no geometry. A **landmark chosen by name** (D202) is not a spot either: its
 * point is where its label sits — an island's middle, a headland's tip, the town — which is land,
 * and a circle there would pin the open water on the island and miss the water. It pins what the
 * rest of its `where` names (a wedge, a bay), else nothing. A *tap* that took a landmark's name is
 * still the tap, and pins its circle. A place said only in the author's **words** is nowhere on the map.
 *
 * `sightingPin` is the whole of what's filed, so the sheet can run it too and say, before anyone posts, which
 * of these will be on the map and which won't (`sightingPinHints`).
 */

import type { MultiPolygon, Polygon, Position } from 'geojson';
import { lakeAxis, type SilhouetteData } from './bodySilhouette';
import {
  coveredFraction,
  haversineMeters,
  type LatLng,
  pointInPolygon,
  polygonBBox,
  polygonUnion,
  ringSelfIntersects,
  simplifyUncrossed,
} from './geometry';
import { DUPLICATE_MATCH_METERS } from './hazardCluster';
import {
  distanceToHazard,
  HAZARD_MAX_VERTICES,
  type HazardShape,
  hazardFootprint,
  storableShape,
} from './hazardGeometry';
import { type LakeAxis, type PartitionSector, tooLongForParts } from './lakeParts';
import { hazardOnWater } from './pinPlacement';
import { type ChipInput, sightingsOf } from './reportFields';
import { SIGHTING_LABELS } from './reportView';
import { type SectorFrame, sectorFrame, sectorPolygon } from './sectorGeometry';
import {
  HAZARD_TYPE_LABELS,
  HAZARD_TYPES,
  type HazardType,
  type Sector,
  type Sighting,
} from './types';
import {
  describeSighting,
  describeWhere,
  isWholeLakeOpen,
  onlyInWords,
  unnamedSpot,
  type Where,
  type WherePoint,
} from './where';

/**
 * The idempotency key of a Report's sighting pin filed on its own (B07, `posts.fileSightingPins`):
 * the Report's key, the lake the pin went on (the id the Report names, as sent), and the sighting
 * itself, as the server normalized it. The Post sent later skips deriving a sighting whose pin it
 * bundles under this key — no geometry asked twice — and a sighting edited since, or a Report
 * moved to another lake since, is a different key, so it is pinned afresh where it now is.
 */
export function sightingPinKey(
  reportKey: string,
  waterBodyId: string | undefined,
  sighting: { type: Sighting; where?: Where },
): string {
  const text = JSON.stringify([
    waterBodyId ?? null,
    sighting.type,
    pickedPlace(sighting.where) ?? null,
  ]);
  return `${reportKey}:pin:${fnv1a(text, 0x811c9dc5)}${fnv1a(text, 0x050c5d1f)}`;
}

/**
 * A `where` without the words said beside a place that was picked: they're what its author calls it, and the
 * hazard it makes is the same whatever that is. On their own they're the place, and two are two.
 */
export function pickedPlace(where: Where | undefined): Where | undefined {
  if (where?.words === undefined || onlyInWords(where)) return where;
  const { words: _said, ...place } = where;
  return place;
}

/**
 * One sighting pin a Report sent on its own (B07, `posts.fileSightingPins`): the key of the sighting
 * it was filed for (`sightingPinKey`), and the pin's id on the map — absent when that sighting
 * needed no pin of its own (a hazard the author drew covers it, it was one already up, or there was no
 * room).
 */
export interface SentPin {
  key: string;
  id?: string;
  /** The hazard they'd said that sighting was, where that's why it needed none: it holds only while they say so. */
  saidSame?: string;
}

/**
 * The keys a Report's sightings could have a pin under (`sightingPinKey`), each once: every open
 * water or thin ice sighting with a place, from its sightings as the server normalizes them
 * (`normalizeSightings`). A sent pin whose key isn't here belongs to a sighting since changed or
 * removed. `pinning` keeps only those this side can tell make a pin (`sightingsMakePins`, without
 * a lake's landmarks): what a send still owes the map.
 */
export function sightingPinKeys(
  reportKey: string,
  waterBodyId: string | undefined,
  sightings: readonly { type: Sighting; where?: Where }[],
  pinning = false,
): string[] {
  const keys: string[] = [];
  for (const sighting of sightings) {
    if (SIGHTING_HAZARD_TYPE[sighting.type] === undefined || sighting.where === undefined) continue;
    if (pinning && !sightingsMakePins([sighting])) continue;
    const key = sightingPinKey(reportKey, waterBodyId, sighting);
    if (!keys.includes(key)) keys.push(key);
  }
  return keys;
}

/**
 * What a sighting says, as one key: its kind and its place, whatever order the place's parts come in (a
 * stored row's come back sorted). A point is where they put it, not what the map calls the spot: a
 * landmark a moderator has renamed or taken away since leaves the same answer, and so does what they typed
 * beside it (`pickedPlace`). Two that share it are the
 * same answer, and a pin carries the one it was made for (`hazards.fromSighting`), so taking the answer
 * off a report finds its pin.
 */
export function sightingKey(sighting: { type: Sighting; where?: Where }): string {
  const { point, ...place } = pickedPlace(sighting.where) ?? {};
  const spot = point && { coord: point.coord, radiusMeters: point.radiusMeters };
  const text = JSON.stringify([sighting.type, sorted({ ...place, point: spot })]);
  return `${fnv1a(text, 0x811c9dc5)}${fnv1a(text, 0x050c5d1f)}`;
}

/** What an edit says beside a sighting whose hazard has been moved on the map since. */
export const MOVED_SIGHTING_HINT =
  'You’ve moved a hazard this put on the map. Your report says where it is now, not where you first put it.';

/** The same, of one they then took off the map as well. */
export const TAKEN_BACK_SIGHTING_HINT =
  'You moved a hazard this put on the map, and then took it off. Your report doesn’t say where it was.';

/**
 * A report's sightings in words, each once, with where each was. **One whose hazard its author has moved since
 * says only that it's part of the lake** (D615): where it is now is the hazard's to say, and where it was
 * put first would read as a second one.
 */
export function describeSightings(
  report: Parameters<typeof sightingsOf>[0] & { movedSightings?: readonly string[] },
  bayNames?: Readonly<Record<string, string>>,
): string[] {
  const moved = new Set(report.movedSightings);
  /** Each line, with the spots it's for: two marked in one bay are one line, and never "at one spot". */
  const lines = new Map<
    string,
    { said: ReturnType<typeof sightingsOf>[number]; spots: Set<string> }
  >();
  for (const said of sightingsOf(report)) {
    const key = sightingKey(said);
    const line = moved.has(key)
      ? `${SIGHTING_LABELS[said.type]}, part of the lake`
      : describeSighting(said, bayNames);
    const one = lines.get(line) ?? { said, spots: new Set() };
    if (!moved.has(key) && unnamedSpot(said.where) !== undefined) one.spots.add(key);
    lines.set(line, one);
  }
  return [...lines].map(([line, { said, spots }]) =>
    spots.size < 2 ? line : describeSighting(said, bayNames, undefined, spots.size),
  );
}

/**
 * The `where` the highlight draws, for a report whose chips may each say a different place: the
 * **first located chip's `where`, whole** — its sector and its bay together, as that one
 * observation stated them. Never a sector from one chip beside a bay from another: "black ice,
 * south end" plus a thickness reading in North Bay is not "the south end of North Bay", and a card
 * that drew both would compose a place no one claimed. One highlight per card — a report that says
 * "black ice north, slush south" is a report the reader opens. A chip located by a point alone is
 * not one the card can draw.
 *
 * **What was seen, not skated, is the one place a card puts in words** ("Frozen over, north end"), so
 * where there is one the highlight is its, or nobody's: another chip's place beside those words reads
 * as theirs. One whose hazard was moved since has no part to draw, as it has none to say (D615).
 */
export function reportWhereSummary(report: {
  iceTypes: readonly { where?: Where }[];
  surfaceTags: readonly { where?: Where }[];
  iceThickness?: { readings: readonly { where?: Where }[] };
  sightings?: readonly ChipInput<Sighting>[];
  sighting?: Sighting;
  movedSightings?: readonly string[];
}): { sector?: Sector; subAreaId?: string } {
  const seen = sightingsOf(report);
  const moved = new Set(report.movedSightings);
  const chips: readonly { where?: Where }[] =
    seen.length > 0
      ? seen.filter((sighting) => !moved.has(sightingKey(sighting)))
      : [...report.iceTypes, ...report.surfaceTags, ...(report.iceThickness?.readings ?? [])];
  const located = chips.find(
    (c) => c.where?.sector !== undefined || c.where?.subAreaId !== undefined,
  )?.where;
  return {
    ...(located?.sector !== undefined ? { sector: located.sector } : {}),
    ...(located?.subAreaId !== undefined ? { subAreaId: located.subAreaId } : {}),
  };
}

/** How a hazard made from an answer describes itself: with the answer, which is nothing anybody wrote. */
const FROM_AN_ANSWER = 'Seen, not skated: ';
export const answerPinWords = (answer: string): string => `${FROM_AN_ANSWER}${answer}`;

/**
 * A hazard's words as a reader has them now. One an answer put up before water seen open was called *Open
 * water* (D658) is stored with what that answer said then.
 */
export const hazardWordsNow = (description: string): string =>
  description.startsWith(`${FROM_AN_ANSWER}Still open`)
    ? description.replace('Still open', SIGHTING_LABELS.open)
    : description;

/**
 * Did an answer put this up? One made before pins were told apart (`fromSighting`) is known by its words.
 */
export const isAnswerPin = (pin: { description?: string; fromSighting?: string }): boolean =>
  pin.fromSighting !== undefined || pin.description?.startsWith(FROM_AN_ANSWER) === true;

/** What a person wrote on a hazard, if they did. */
export const wroteOnHazard = (pin: {
  description?: string;
  fromSighting?: string;
}): string | undefined => (isAnswerPin(pin) ? undefined : pin.description || undefined);

/**
 * What a report tells its author of a hazard they moved, and then took back: about the marker, never the ice
 * (D3). Nobody else is told of the move (D624): all that matters to them is where a hazard is now.
 */
export const MOVED_THEN_TAKEN_BACK = 'You moved this one, and then took it off the map';

const DRAWN = 'drawn:';
/**
 * What the report keeps of one filed with the hazard form, where an answer has its `sightingKey`: what it was,
 * and nothing of where.
 */
export const drawnHazardKey = (type: HazardType): string => `${DRAWN}${type}`;
/** What one of those was, or `undefined` for an answer's key. No edit of the report changes it. */
export const drawnHazardOf = (key: string): HazardType | undefined =>
  HAZARD_TYPES.find((type) => drawnHazardKey(type) === key);

/** The ones of those a report has, by what its hazard was: an answer's once, and each of the drawn. */
export function sightingsTakenBack(
  report: Parameters<typeof sightingsOf>[0] & { movedThenTakenBack?: readonly string[] },
): { key: string; label: string }[] {
  const gone = new Set(report.movedThenTakenBack);
  const found = new Map<string, { key: string; label: string }>();
  for (const sighting of sightingsOf(report)) {
    const [key, type] = [sightingKey(sighting), SIGHTING_HAZARD_TYPE[sighting.type]];
    if (gone.has(key) && type !== undefined)
      found.set(key, { key, label: HAZARD_TYPE_LABELS[type] });
  }
  const drawn = (report.movedThenTakenBack ?? []).flatMap((key, i) => {
    const type = drawnHazardOf(key);
    return type === undefined ? [] : [{ key: `${key}:${i}`, label: HAZARD_TYPE_LABELS[type] }];
  });
  return [...found.values(), ...drawn];
}

/** A value with every object's keys in order, and the absent ones left out. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, v]) => [key, sorted(v)]),
  );
}

const encoder = new TextEncoder();

function fnv1a(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (const byte of encoder.encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** What the sheet says under a located open or skim sighting: the author is the claimant (D196). */
export const SIGHTING_PIN_HINT =
  'Open water or skim ice with a place goes on the map as a hazard, under your name.';

/**
 * Does any of these sightings become a pin? The sheet shows `SIGHTING_PIN_HINT` when it does, so
 * this is the server's rule (`whereNamesPinShape`), not "has a `where`": a sighting near shore or
 * of an extent alone has a place and no pin, and the hint must not promise one.
 */
export function sightingsMakePins(
  sightings: readonly { type: Sighting; where?: Where }[],
  /** The body's landmark label points by id, so a landmark chosen by name promises no pin. */
  landmarkPoints?: Readonly<Record<string, LatLng>>,
): boolean {
  return sightings.some(
    (s) =>
      SIGHTING_HAZARD_TYPE[s.type] !== undefined &&
      s.where !== undefined &&
      whereNamesPinShape(s.where, landmarkPoints),
  );
}

/** A body's landmarks as the label points `whereNamesPinShape` reads, by id — `undefined` with none. */
export function landmarkPointsOf(
  body: { landmarks: readonly { _id: string; point: LatLng }[] } | null | undefined,
): Record<string, LatLng> | undefined {
  if (!body || body.landmarks.length === 0) return undefined;
  return Object.fromEntries(body.landmarks.map((l) => [l._id, l.point]));
}

/**
 * Is this `where`'s point a landmark chosen by name, not a tap that took its name (D202)? The
 * picker says which (`byName`, set only by a chip or the search) — never the distance alone, since
 * a thumb can land on the label (Greptile P1 on #84). And the point must still sit on the label: a
 * landmark moved since the choice leaves a point that is no longer where the label is. Anything
 * short of both reads as a tap, the safe reading, since a tap pins its circle rather than nothing.
 */
export function landmarkChosenByName(
  where: Where,
  landmarkPoints?: Readonly<Record<string, LatLng>>,
): boolean {
  const point = where.point;
  if (point?.byName !== true || point.landmarkId === undefined) return false;
  const label = landmarkPoints?.[point.landmarkId];
  return label !== undefined && haversineMeters(label, point.coord) < LABEL_POINT_M;
}

/** A landmark chosen by name that isn't among those known here: nothing says yet whether its point is its label. */
export const labelUnknown = (
  point: WherePoint | undefined,
  landmarkPoints?: Readonly<Record<string, LatLng>>,
): boolean =>
  point?.byName === true &&
  point.landmarkId !== undefined &&
  landmarkPoints?.[point.landmarkId] === undefined;

/**
 * Does this `where` name a shape a pin can take — a tapped point, a partition wedge (of the lake or
 * of a bay), or a bay whole (`head` / `mouth` read as the bay)? The one rule both the sheet's hint
 * and `sightingHazardShape` read. The server can still derive nothing from a shape this accepts —
 * a bay the body does not know, an outline with no frame, a wedge no simplification fits — and those
 * are the edges the sheet cannot see from where it stands.
 */
export function whereNamesPinShape(
  where: Where,
  landmarkPoints?: Readonly<Record<string, LatLng>>,
): boolean {
  // A landmark chosen by name is a place, not a spot on the water (D202): it pins only what the
  // rest of the `where` names. A tap that took a landmark's name is still the tap.
  if (where.point && !landmarkChosenByName(where, landmarkPoints)) return true;
  if (where.sector === undefined) return where.subAreaId !== undefined;
  if (PARTITION.has(where.sector)) return true;
  return where.subAreaId !== undefined && (where.sector === 'head' || where.sector === 'mouth');
}

/** The sightings that are hazards when located, and the hazard each one is. */
export const SIGHTING_HAZARD_TYPE: Partial<Record<Sighting, HazardType>> = {
  open: 'open_water',
  skim: 'thin_ice',
};

export interface SightingGeometryContext {
  /** The body's outline. */
  outline: Polygon | MultiPolygon;
  /** Honored as the sector origin when it is inside the water (`sectorFrame`). */
  interiorPoint?: LatLng;
  /** The body's bays by id, for a `where` that names one. */
  bays?: Readonly<Record<string, Polygon | MultiPolygon>>;
  /**
   * The label points of the landmarks the sightings name (D202), by id — a point chosen by name
   * that still sits on one has no water geometry of its own (`landmarkChosenByName`).
   */
  landmarkPoints?: Readonly<Record<string, LatLng>>;
}

/** A point chosen by name this close to its landmark's label point still sits on the label. */
const LABEL_POINT_M = 1;

const PARTITION = new Set<string>(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW', 'middle']);

/** Tolerances tried in turn until a clipped wedge fits the hazard vertex cap. */
const SIMPLIFY_LADDER_M = [0, 5, 10, 20, 40, 80, 160];

function vertexCount(geom: Polygon | MultiPolygon): number {
  const parts = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
  return parts.reduce((n, rings) => n + rings.reduce((m, ring) => m + ring.length, 0), 0);
}

const crossesItself = (geom: Polygon | MultiPolygon): boolean =>
  (geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates).some((rings) =>
    rings.some((ring) => ringSelfIntersects(ring)),
  );

/**
 * The geometry, simplified until it fits the hazard vertex cap; `null` when it cannot. Never one that
 * crosses itself: that can't be stored, so the open water it was cut for would be on nobody's map (D3).
 */
export function fitToVertexCap(geom: Polygon | MultiPolygon): Polygon | MultiPolygon | null {
  for (const tolerance of SIMPLIFY_LADDER_M) {
    const candidate = tolerance === 0 ? geom : simplifyGeometry(geom, tolerance);
    if (candidate && vertexCount(candidate) <= HAZARD_MAX_VERTICES && !crossesItself(candidate)) {
      return candidate;
    }
  }
  return null;
}

function simplifyGeometry(
  geom: Polygon | MultiPolygon,
  toleranceM: number,
): Polygon | MultiPolygon | null {
  const simplified = (ring: Position[]): Position[] | null => {
    const out = simplifyUncrossed(ring, toleranceM, HAZARD_MAX_VERTICES);
    return out.length >= 4 ? out : null;
  };
  const simplifyPart = (rings: Position[][]): Position[][] | null => {
    const outer = rings[0] ? simplified(rings[0]) : null;
    if (!outer) return null; // the part simplified away entirely
    const holes = rings.slice(1).flatMap((r) => {
      const s = simplified(r);
      return s ? [s] : []; // a hole too small to survive is dropped, which only grows the pin
    });
    return [outer, ...holes];
  };
  if (geom.type === 'Polygon') {
    const part = simplifyPart(geom.coordinates);
    return part ? { type: 'Polygon', coordinates: part } : null;
  }
  const parts = geom.coordinates.flatMap((p) => {
    const s = simplifyPart(p);
    return s ? [s] : [];
  });
  return parts.length > 0 ? { type: 'MultiPolygon', coordinates: parts } : null;
}

/** What's been worked out for one outline, a lake's or a bay's: its frame, and the shape of each part named. */
interface NamedParts {
  frame?: SectorFrame | null;
  shapes: Map<PartitionSector | null, HazardShape | null>;
}

const named = new WeakMap<Polygon | MultiPolygon, NamedParts>();

/**
 * The shape of a part of the lake said by name (a wedge, a bay, a bay's wedge), or `null` for none. Worked
 * out once for each outline: cutting a part out of a long shoreline is most of what a Report costs the
 * server, and one that says *open* and *skim* for every side of the lake names nine parts, not eighteen. The
 * sheet asks again on every keystroke.
 */
function namedPartShape(where: Where, ctx: SightingGeometryContext): HazardShape | null {
  const bayId = where.subAreaId;
  const bay = bayId !== undefined ? ctx.bays?.[bayId] : undefined;
  if (bayId !== undefined && !bay) return null; // a bay this body does not know
  // Past `whereNamesPinShape`, no partition wedge means the bay whole: `head` and `mouth` wait on
  // the chord editor's mouth line (A09), and a bay is the honest superset of either.
  const sector =
    where.sector !== undefined && PARTITION.has(where.sector)
      ? (where.sector as PartitionSector)
      : null;
  const area = bay ?? ctx.outline;
  let known = named.get(area);
  if (!known) {
    known = { shapes: new Map() };
    named.set(area, known);
  }
  const had = known.shapes.get(sector);
  if (had !== undefined) return had;
  let part: Polygon | MultiPolygon | null = bay ?? null;
  if (sector !== null) {
    if (known.frame === undefined) {
      known.frame = sectorFrame(area, bay ? undefined : ctx.interiorPoint);
    }
    part = known.frame ? sectorPolygon(known.frame, area, sector) : null;
  }
  const fitted = part ? fitToVertexCap(part) : null;
  // A wedge that barely grazes the water is still where it was seen, and the server files it as the
  // band it draws as. One it can file nothing for stays a line on the card: a refusal there would
  // refuse the whole Report.
  const shape: HazardShape | null = fitted ? { geometryKind: 'polygon', geometry: fitted } : null;
  const made = shape && storableShape(shape) !== null ? shape : null;
  known.shapes.set(sector, made);
  return made;
}

/**
 * The hazard a located sighting implies, or `null` when the sighting is not a hazard type or its
 * `where` names no shape. Pure; the server supplies the outline and the bays.
 */
export function sightingHazardShape(
  sighting: { type: Sighting; where?: Where },
  ctx: SightingGeometryContext,
): { type: HazardType; shape: HazardShape } | null {
  const type = SIGHTING_HAZARD_TYPE[sighting.type];
  const where = sighting.where;
  if (!type || !where || !whereNamesPinShape(where, ctx.landmarkPoints)) return null;
  if (where.point && !landmarkChosenByName(where, ctx.landmarkPoints)) {
    return {
      type,
      shape: {
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [where.point.coord.lng, where.point.coord.lat] },
        radiusMeters: where.point.radiusMeters,
      },
    };
  }
  const shape = namedPartShape(where, ctx);
  return shape && { type, shape };
}

/**
 * The hazard a sighting puts on this lake's map, or `null` for none: no shape, or one nowhere near the water
 * (D508), which stays a line on the card. What the server files and what the sheet promises.
 */
export function sightingPin(
  sighting: { type: Sighting; where?: Where },
  ctx: SightingGeometryContext,
): { type: HazardType; shape: HazardShape } | null {
  const derived = sightingHazardShape(sighting, ctx);
  if (derived === null) return null;
  // A side of the lake was cut from its water.
  if (derived.shape.geometryKind === 'polygon' && sighting.where?.subAreaId === undefined) {
    return derived;
  }
  return hazardOnWater(derived.shape, ctx.outline) !== null ? derived : null;
}

/** What the sheet has of a lake to run {@link sightingPin} on: the same, with an outline it may not have. */
export type PinGround = Omit<SightingGeometryContext, 'outline'> & {
  outline: Polygon | MultiPolygon | null;
  /** What its bays are called, and how it lies (`lakeAxis`), to say which part is meant. */
  bayNames?: Readonly<Record<string, string>>;
  axisDeg?: LakeAxis;
};

/** A lake's outline, bays and landmarks as {@link PinGround}. */
export function pinGroundOf(
  lake:
    | {
        polygon: Polygon | MultiPolygon | null;
        silhouette?: Pick<SilhouetteData, 'rings'> | null;
        bays: readonly { id: string; name?: string; polygon?: Polygon | MultiPolygon }[];
        landmarks: readonly { _id: string; point: LatLng }[];
      }
    | null
    | undefined,
): PinGround {
  const landmarkPoints = landmarkPointsOf(lake);
  return {
    outline: lake?.polygon ?? null,
    bays: Object.fromEntries(
      (lake?.bays ?? []).flatMap((b) => (b.polygon ? [[b.id, b.polygon]] : [])),
    ),
    bayNames: Object.fromEntries((lake?.bays ?? []).map((b) => [b.id, b.name ?? 'that bay'])),
    axisDeg: lakeAxis(lake?.silhouette),
    ...(landmarkPoints !== undefined ? { landmarkPoints } : {}),
  };
}

/**
 * Does this `where` most likely mean less water than it names? A bay or a part of the lake with a landmark
 * beside it: they named the landmark to say where in there. Or a bay by itself that's too long for anybody to
 * mean all of (`tooLongForParts`). It's still a hazard over the whole until the water is marked (D3), so they
 * are asked, and never made to.
 */
export function meansLess(
  where: Where,
  ground: Pick<PinGround, 'bays' | 'landmarkPoints'>,
): boolean {
  const { point, subAreaId } = where;
  if (point !== undefined) {
    const named =
      landmarkChosenByName(where, ground.landmarkPoints) ||
      labelUnknown(point, ground.landmarkPoints);
    return named && (subAreaId !== undefined || where.sector !== undefined);
  }
  const bay = subAreaId === undefined ? undefined : ground.bays?.[subAreaId];
  return bay !== undefined && tooLongForParts(bay);
}

/** What goes up of a place that {@link meansLess} than it names, till the water is marked. */
function wholeForNow({ subAreaId, sector }: Where, ground: PinGround): string {
  const bay = subAreaId === undefined ? undefined : (ground.bayNames?.[subAreaId] ?? 'that bay');
  // The head or the mouth of a bay is drawn as all of it (`namedPartShape`).
  const part =
    sector !== undefined && PARTITION.has(sector)
      ? `the ${describeWhere({ sector, ...(subAreaId !== undefined ? { subAreaId } : {}) }, ground.bayNames, ground.axisDeg)}`
      : bay;
  return `All of ${part} goes on the map for now. Mark the water to show just the part you mean.`;
}

/** Will it be on the map? `unsure` where the outline or the landmark that settles it isn't known here. */
export type PinOutlook = 'pin' | 'no_pin' | 'unsure';

export function sightingPinOutlook(
  sighting: { type: Sighting; where?: Where },
  ground: PinGround,
): PinOutlook {
  const { type, where } = sighting;
  if (SIGHTING_HAZARD_TYPE[type] === undefined || where === undefined) return 'no_pin';
  if (!whereNamesPinShape(where, ground.landmarkPoints)) return 'no_pin';
  // The server has the landmark, or knows that it's gone.
  if (labelUnknown(where.point, ground.landmarkPoints)) return 'unsure';
  const { outline } = ground;
  const spot = where.point !== undefined && !landmarkChosenByName(where, ground.landmarkPoints);
  const bayUnseen =
    !spot && where.subAreaId !== undefined && ground.bays?.[where.subAreaId] === undefined;
  if (outline === null || bayUnseen) return 'unsure';
  return sightingPin(sighting, { ...ground, outline }) !== null ? 'pin' : 'no_pin';
}

/** Said of one whose outline or landmark hasn't come, so no hazard is promised that may not be made. */
export const SIGHTING_PIN_UNSURE_HINT =
  'We can’t tell yet whether this will go on the map as a hazard. This lake hasn’t loaded all the way.';

/** Said where whoever's reporting can't post hazards, whatever they've marked. */
export const SIGHTING_PIN_REFUSED_HINT =
  'You can’t put hazards on the map right now, so this is only in your report.';

/** Said of open water on all of the lake: the map has nowhere to put it, and there's no place to ask for. */
export const WHOLE_LAKE_PIN_HINT =
  'Open water on the whole lake goes in your report, and not on the map. Only hazards with a place go there.';

const MARK_TO_PIN = 'Mark the water to put it there.';

/**
 * **What the sheet says of each open water or skim ice sighting before it's posted**: that it goes on the
 * map, that it won't, or that more of the lake does than they likely mean. Never nothing: one that quietly
 * stays off the map is a hazard its author thinks everyone has been told of (D3).
 */
export function sightingPinHints(
  sightings: readonly { type: Sighting; where?: Where }[],
  ground: PinGround,
  /** `profiles.canPostHazards`, which the server leaves the hazard off for. */
  canPost = true,
  /** What the whole lake put aside (`setAsideWords`), for the end of its line. */
  aside: string | null = null,
): string[] {
  if (!canPost) {
    return sightings.some((s) => SIGHTING_HAZARD_TYPE[s.type] !== undefined)
      ? [[SIGHTING_PIN_REFUSED_HINT, aside].filter(Boolean).join(' ')]
      : [];
  }
  const of = new Map<Sighting, PinOutlook[]>();
  const wholes = new Set<string>();
  for (const s of sightings) {
    if (SIGHTING_HAZARD_TYPE[s.type] === undefined || isWholeLakeOpen(s)) continue;
    const outlook = sightingPinOutlook(s, ground);
    of.set(s.type, [...(of.get(s.type) ?? []), outlook]);
    if (outlook === 'pin' && s.where !== undefined && meansLess(s.where, ground))
      wholes.add(wholeForNow(s.where, ground));
  }
  const all = [...of.values()].flat();
  return [
    ...(all.includes('pin') ? [SIGHTING_PIN_HINT] : []),
    ...wholes,
    ...(all.includes('unsure') ? [SIGHTING_PIN_UNSURE_HINT] : []),
    ...(sightings.some(isWholeLakeOpen)
      ? [[WHOLE_LAKE_PIN_HINT, aside].filter(Boolean).join(' ')]
      : []),
    ...[...of].flatMap(([type, outlooks]) => {
      const off = outlooks.filter((o) => o === 'no_pin').length;
      if (off === 0) return [];
      const label = `“${SIGHTING_LABELS[type]}”`;
      if (off === outlooks.length) return [`${label} won’t be on the map yet. ${MARK_TO_PIN}`];
      return [
        `${off} of your ${outlooks.length} places for ${label} won’t be on the map yet. ${MARK_TO_PIN}`,
      ];
    }),
  ];
}

/**
 * How much of a derived pin the author's own pins must cover for it to be theirs already: all of
 * it, give or take the clipper's float noise.
 */
const DRAWN_COVERS_FRACTION = 0.999;

/**
 * Was the tap on the drawing, give or take what the map calls one spot (`DUPLICATE_MATCH_METERS`)?
 * A tapped point's circle is the app's guess at how far around it to warn, and never something the
 * person said; the lead they drew under it is what they meant. A bay or a side of the lake is theirs,
 * so those must be covered.
 */
function tappedAt(derived: HazardShape, drawn: HazardShape): boolean {
  if (derived.geometryKind !== 'point_radius' || derived.geometry.type !== 'Point') return false;
  const [lng = 0, lat = 0] = derived.geometry.coordinates;
  return distanceToHazard({ lat, lng }, drawn) <= DUPLICATE_MATCH_METERS;
}

/**
 * Did the author already draw this — a pin of the same type that a tapped point lands on
 * (`tappedAt`), or pins of the same type that, together, cover the derived shape? Covering, not touching
 * (Greptile P1 on #82): a small pin inside a reported wedge is a finer claim about *part* of it, and
 * skipping the wedge for it would leave the rest of what they reported unwarned. Both are written then,
 * and both stay up.
 * Fails open: a footprint or clipper failure reads as "not covered", and the derived pin is written.
 */
export function drawnCoversDerived(
  derived: { type: HazardType; shape: HazardShape },
  drawn: readonly { type: HazardType; shape: HazardShape }[],
): boolean {
  const same = drawn.filter((d) => d.type === derived.type);
  if (same.length === 0) return false;
  try {
    if (same.some((d) => tappedAt(derived.shape, d.shape))) return true;
    const cover = polygonUnion(same.map((d) => hazardFootprint(d.shape)));
    return (
      cover !== null &&
      coveredFraction(hazardFootprint(derived.shape), cover) >= DRAWN_COVERS_FRACTION
    );
  } catch {
    return false;
  }
}

/** A hazard on the map, as it was drawn and, where the shore cut it or others were folded in, as it shows. */
export interface MappedHazard {
  type: HazardType;
  shape: HazardShape;
  shown?: Polygon | MultiPolygon;
}

/**
 * **Could this sighting be of that hazard?** The same kind, and it covers what was said, as a lead the
 * author drew themselves would (`drawnCoversDerived`). Only ever a question to ask them: *yes* is theirs
 * to say, and until they do, theirs is a hazard of its own. One that covers only part of what they saw
 * isn't asked about, since a *yes* would leave the rest with no warning on it.
 */
export function mayBeSameHazard(
  derived: { type: HazardType; shape: HazardShape },
  hazard: MappedHazard,
): boolean {
  const { type, shape, shown } = hazard;
  if (type !== derived.type) return false;
  try {
    if (tappedAt(derived.shape, shape)) return true;
    const cover = shown ?? hazardFootprint(shape);
    if (tappedAt(derived.shape, { geometryKind: 'polygon', geometry: cover })) return true;
    const seen = hazardFootprint(derived.shape);
    // Laying one over the other is slow, and a busy lake has many: a spot they saw that isn't in it is
    // answer enough.
    return (
      spotsIn(seen).every((spot) => pointInPolygon(spot, cover)) &&
      coveredFraction(seen, cover) >= DRAWN_COVERS_FRACTION
    );
  } catch {
    return false;
  }
}

/** Spots spread over an area, those of a grid across it that are inside. */
function spotsIn(area: Polygon | MultiPolygon): LatLng[] {
  const { minLat, maxLat, minLng, maxLng } = polygonBBox(area);
  const along = [1 / 8, 3 / 8, 5 / 8, 7 / 8];
  return along
    .flatMap((up) =>
      along.map((across) => ({
        lat: minLat + up * (maxLat - minLat),
        lng: minLng + across * (maxLng - minLng),
      })),
    )
    .filter((spot) => pointInPolygon(spot, area));
}
