/**
 * Which imported launches stand on an island nobody can get to by road (D788, D789).
 *
 * ## What is asked, and why it needs no map of every road
 *
 * An island in a lake is a hole in the lake's own outline, so whatever joins it to the shore has to
 * cross that hole's edge. Only the ways with a point in a lake are read ({@link lakesToRead}), not the
 * road network of five states, and an island is joined when they lead off it to the lake's own shore,
 * by way of other islands or not ({@link joinedIslands}).
 *
 * ## What it leaves alone, each because a wrong removal costs more than a stray pin
 *
 * - **Everything on the mainland**, however far from a road: a walk in is a way in.
 * - **An island in the sea.** Its edge is coastline, never a hole in a lake, so it isn't seen here.
 *   People live on those, and skate their own ponds (the founder, 2027-01-02).
 * - **An island close to shore** with no bridge drawn: a bridge that short may only be missing.
 * - **A piling or a rock**, which the map may draw as land ({@link SMALLEST_ISLAND_SQ_M}).
 * - **Anywhere outside our states**: the archive's roads stop at the border, so a missing road there
 *   says nothing. Six launches off Ontario's Long Sault Parkway looked cut off this way, and aren't.
 *
 * A private road counts as joined. It says who may drive there, not whether the map is right.
 */

import {
  type BBox,
  bboxIntersects,
  distanceToShorelineMeters,
  expandBBox,
  type LatLng,
  pointInPolygon,
  polygonBBox,
  shapeReaches,
  surfaceAreaSqM,
} from '@skating/core';
import type { Feature, Geometry, MultiPolygon, Polygon, Position } from 'geojson';
import type { AccessFeature } from './accessTransform';

/** How near a launch is to an island, or to other land, to be at it: the import's own shore reach. */
export const AT_SHORE_M = 30;

/** Water this narrow might have a bridge the map is missing, so an island across it is left alone. */
export const BRIDGE_MAY_BE_MISSING_M = 50;

/**
 * A hole in the water smaller than this is a piling, a lock wall or a rock, drawn as land. Nobody
 * launches from one, so a dock beside it is somebody else's. The smallest island with a launch of its
 * own on a lake we list is Fred Island on Cranberry Lake, at about 900 m².
 */
export const SMALLEST_ISLAND_SQ_M = 500;

/** How near an island a ferry stops, when it is that island's ferry. */
const FERRY_LANDS_WITHIN_M = 150;

/**
 * Launches the founder took off by name (2027-01-02), from the list of those the rule can't be sure
 * of. Each was looked at: on an aerial photo, or on the whole map of both sides of the border. **A
 * judgment about one place, not a pattern**: the rule stays as careful as it is everywhere else.
 */
export const CUT_OFF_BY_NAME: ReadonlyMap<string, string> = new Map([
  // Eighth Lake, NY. 44 m off a shore with no road; the aerial photo shows open water and no bridge.
  ['way/250816265', 'Eighth Lake'],
  ['way/250816266', 'Eighth Lake'],
  // Province Island, Lake Memphremagog. On the Québec side, where we hold no roads: read there
  // separately, it has a track of its own, 1 km of water round it, and no bridge or ferry.
  ['way/436775475', 'Province Island'],
  ['way/436775476', 'Province Island'],
]);

/** One water outline with islands in it. */
export interface IslandLake {
  outer: Polygon;
  box: BBox;
  islands: { ring: Polygon; box: BBox }[];
}

/** A way people or cars go along, or a ferry's line. */
export interface LinkWay {
  kind: 'way' | 'ferry';
  coords: readonly Position[];
  box: BBox;
}

type Tagged = Feature<Geometry, Record<string, unknown>>;

const polygonOf = (ring: Position[]): Polygon => ({ type: 'Polygon', coordinates: [ring] });

/** The lakes with islands in one exported water feature; none for anything else. */
export function islandLakesOf(feature: Tagged): IslandLake[] {
  const { geometry, properties } = feature;
  if (properties?.natural !== 'water' && properties?.landuse !== 'reservoir') return [];
  if (geometry?.type !== 'Polygon' && geometry?.type !== 'MultiPolygon') return [];
  const parts = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  return parts.flatMap(([shore, ...holes]) => {
    const islands = holes
      .map(polygonOf)
      .filter((ring) => surfaceAreaSqM(ring) >= SMALLEST_ISLAND_SQ_M)
      .map((ring) => ({ ring, box: polygonBBox(ring) }));
    if (shore === undefined || islands.length === 0) return [];
    const outer = polygonOf(shore);
    return [{ outer, box: polygonBBox(outer), islands }];
  });
}

/** `highway` values that are no way anywhere yet, or any more. */
const NOT_A_WAY = new Set(['proposed', 'razed', 'abandoned']);

/** An exported line as something that could join an island to land, or `null`. */
export function linkWayOf(feature: Tagged): LinkWay | null {
  const { geometry, properties } = feature;
  if (geometry?.type !== 'LineString' || geometry.coordinates.length < 2) return null;
  const highway = properties?.highway;
  const walked =
    (typeof highway === 'string' && !NOT_A_WAY.has(highway)) || properties?.man_made === 'pier';
  if (!walked && properties?.route !== 'ferry') return null;
  return {
    kind: walked ? 'way' : 'ferry',
    coords: geometry.coordinates,
    box: polygonBBox(geometry),
  };
}

/** A launch at one or more of a lake's islands, by their place in {@link IslandLake.islands}. */
interface Landing {
  launch: AccessFeature;
  lake: IslandLake;
  at: number[];
}

/** Is the launch, as it is drawn or as a dot, within `meters` of an edge? */
function launchReaches(launch: AccessFeature, edge: Polygon, meters: number): boolean {
  if (launch.shape === undefined) return distanceToShorelineMeters(launch.point, edge) <= meters;
  const drawn: MultiPolygon = {
    type: 'MultiPolygon',
    coordinates: launch.shape.map((ring) => [ring]),
  };
  return shapeReaches(drawn, edge, meters);
}

function launchBox(launch: AccessFeature): BBox {
  const line = [[launch.point.lng, launch.point.lat], ...(launch.shape ?? []).flat()];
  return expandBBox(polygonBBox({ type: 'LineString', coordinates: line }), AT_SHORE_M);
}

/**
 * Every launch that is at an island and not at the lake's own shore. One within reach of both is a
 * dock off the mainland beside a rock, or may as well be, and is left alone.
 */
export function landingsOnIslands(
  launches: readonly AccessFeature[],
  lakes: readonly IslandLake[],
): Landing[] {
  return launches.flatMap((launch) => {
    if (launch.kind !== 'put_in' || launch.refused !== undefined) return [];
    const box = launchBox(launch);
    return lakes.flatMap((lake) => {
      if (!bboxIntersects(box, lake.box)) return [];
      const at = lake.islands.flatMap((island, i) =>
        bboxIntersects(box, island.box) &&
        (pointInPolygon(launch.point, island.ring) ||
          launchReaches(launch, island.ring, AT_SHORE_M))
          ? [i]
          : [],
      );
      if (at.length === 0 || launchReaches(launch, lake.outer, AT_SHORE_M)) return [];
      return [{ launch, lake, at }];
    });
  });
}

const cornerOf = ([lng, lat]: Position): LatLng => ({ lat: lat as number, lng: lng as number });

/**
 * The water whose ways have to be read, filled in, as the one shape `osmium extract` takes. A lake on
 * another's island is left out: it is inside the other already, and two shapes one inside the other
 * read as a hole.
 */
export function lakesToRead(landings: readonly Landing[]): MultiPolygon | null {
  const lakes = [...new Set(landings.map((l) => l.lake))];
  const inAnother = (lake: IslandLake) =>
    lakes.some(
      (other) =>
        other !== lake &&
        other.islands.some(
          (island) =>
            bboxIntersects(island.box, lake.box) &&
            pointInPolygon(cornerOf(lake.outer.coordinates[0]?.[0] as Position), island.ring),
        ),
    );
  const coordinates = lakes.filter((l) => !inAnother(l)).map((l) => l.outer.coordinates);
  return coordinates.length > 0 ? { type: 'MultiPolygon', coordinates } : null;
}

/** Two ways meet where they share a point of the map, which every export writes the same. */
const pointKey = ([lng, lat]: Position): string =>
  `${(lat as number).toFixed(7)},${(lng as number).toFixed(7)}`;

/**
 * Which of a lake's islands a way leads off to its shore, over other islands or not.
 *
 * Each way joins everything it has a point on: an island, the shore (any point outside the lake), or a
 * spot on the water, where the next way may carry on. A footpath drawn out along a dock joins the
 * island to a spot on the water and no further.
 */
export function joinedIslands(lake: IslandLake, ways: readonly LinkWay[]): ReadonlySet<number> {
  const SHORE = 'shore';
  const parent = new Map<string, string>();
  const root = (key: string): string => {
    let at = key;
    for (let up = parent.get(at); up !== undefined; up = parent.get(at)) at = up;
    return at;
  };
  const join = (a: string, b: string) => {
    const [from, to] = [root(a), root(b)];
    if (from !== to) parent.set(from, to);
  };
  const standsOn = (position: Position): string => {
    const corner = cornerOf(position);
    const spot: BBox = {
      minLat: corner.lat,
      maxLat: corner.lat,
      minLng: corner.lng,
      maxLng: corner.lng,
    };
    const island = lake.islands.findIndex(
      (i) => bboxIntersects(spot, i.box) && pointInPolygon(corner, i.ring),
    );
    if (island !== -1) return `island ${island}`;
    return bboxIntersects(spot, lake.box) && pointInPolygon(corner, lake.outer)
      ? pointKey(position)
      : SHORE;
  };
  for (const way of ways) {
    if (way.kind !== 'way' || !bboxIntersects(way.box, lake.box)) continue;
    const [first, ...rest] = way.coords.map(standsOn);
    for (const next of rest) join(first as string, next);
  }
  const shore = root(SHORE);
  return new Set(lake.islands.flatMap((_, i) => (root(`island ${i}`) === shore ? [i] : [])));
}

/** What became of the launches at islands no way leads to. */
export interface IslandVerdict {
  /** Launches to refuse, by OSM id. */
  cutOff: Set<string>;
  /** Launches on an island no way leads to, left alone, and why: for somebody to look at. */
  unsure: { externalId: string; why: 'close to shore' | 'outside our states' }[];
}

/**
 * Which launches are cut off.
 *
 * **A ferry across the lake the launch is on is no way there** (D789): it doesn't run when that lake is
 * frozen. One to an island with its own pond still is, for that pond.
 */
export function judgeIslandLaunches(
  /** This run's features, which may be one state's: a named launch that isn't among them isn't cut off. */
  features: readonly AccessFeature[],
  landings: readonly Landing[],
  ways: readonly LinkWay[],
  /** Whether we hold this place's roads: is it in one of our states? */
  covered: (point: LatLng) => boolean,
): IslandVerdict {
  const named = features.filter(
    (f) => f.kind === 'put_in' && f.refused === undefined && CUT_OFF_BY_NAME.has(f.externalId),
  );
  const verdict: IslandVerdict = {
    cutOff: new Set(named.map((f) => f.externalId)),
    unsure: [],
  };
  const stops = ferryStops(ways);
  const joinedOn = new Map<IslandLake, ReadonlySet<number>>();
  for (const { launch, lake, at } of landings) {
    let joined = joinedOn.get(lake);
    if (joined === undefined) {
      joined = joinedIslands(lake, ways);
      joinedOn.set(lake, joined);
    }
    const { externalId } = launch;
    if (at.some((i) => joined.has(i)) || verdict.cutOff.has(externalId)) continue;
    const islands = at.map((i) => lake.islands[i] as IslandLake['islands'][number]);
    if (!covered(launch.point)) {
      verdict.unsure.push({ externalId, why: 'outside our states' });
      continue;
    }
    const land = [lake.outer, ...[...joined].map((i) => lake.islands[i]?.ring as Polygon)];
    if (islands.some((i) => land.some((l) => shapeReaches(i.ring, l, BRIDGE_MAY_BE_MISSING_M)))) {
      verdict.unsure.push({ externalId, why: 'close to shore' });
      continue;
    }
    const onThisLake = islands.some((i) => launchReaches(launch, i.ring, AT_SHORE_M));
    if (!onThisLake && islands.some((i) => hasFerry(i, ways, stops))) continue;
    verdict.cutOff.add(externalId);
  }
  return verdict;
}

/**
 * Where the ferries stop: each end of a line, and a point partway along that a pier or a road shares,
 * which is how one line with several stops is drawn. An end out on the water in the middle of another
 * line is where a route forks off it (Winnipesaukee's cruises do), and nobody gets off there.
 */
function ferryStops(ways: readonly LinkWay[]): Position[] {
  const walked = new Set<string>();
  const partway = new Set<string>();
  for (const { kind, coords } of ways)
    for (const c of kind === 'way' ? coords : coords.slice(1, -1))
      (kind === 'way' ? walked : partway).add(pointKey(c));
  return ways.flatMap(({ kind, coords }) =>
    kind === 'way'
      ? []
      : coords.filter((c, i) => {
          const isEnd = i === 0 || i === coords.length - 1;
          return walked.has(pointKey(c)) || (isEnd && !partway.has(pointKey(c)));
        }),
  );
}

/** Does a ferry land on the island: stop beside it, or have any of its line on it? One that only passes doesn't. */
function hasFerry(
  island: IslandLake['islands'][number],
  ways: readonly LinkWay[],
  stops: readonly Position[],
): boolean {
  const onIt = (c: Position) => pointInPolygon(cornerOf(c), island.ring);
  return (
    stops.some(
      (c) => distanceToShorelineMeters(cornerOf(c), island.ring) <= FERRY_LANDS_WITHIN_M,
    ) ||
    ways.some(
      (way) => way.kind === 'ferry' && bboxIntersects(island.box, way.box) && way.coords.some(onIt),
    )
  );
}

/**
 * The launches with the cut-off ones refused, for the pairing and the loader to read like any other
 * refusal. One its own tags already refuse keeps that reason.
 */
export function refuseCutOff(
  features: readonly AccessFeature[],
  cutOff: ReadonlySet<string>,
): AccessFeature[] {
  return features.map((f) => {
    if (f.kind !== 'put_in' || f.refused !== undefined || !cutOff.has(f.externalId)) return f;
    const { shape: _, ...rest } = f;
    return { ...rest, refused: 'island' };
  });
}
