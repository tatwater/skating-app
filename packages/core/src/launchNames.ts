/**
 * **What every launch and lot on a lake is called** (D756). Its own name, where it has one. Else the bay it's
 * in ("Alton Bay launch"), the place it stands at ("Sandy Point launch"), the town it's in where the lake has
 * more than one ("Wolfeboro launch"), or its side of the lake ("South side launch"), in that order.
 *
 * Two that would be called the same are told apart by what's near each and has a name: the lot it's walked to
 * from, else the nearest place none of the others is nearer to ("Meredith Bay launch, by Church Landing").
 * Only where nothing near has a name does a compass word do it ("Roberts Cove launch, southeast"). Never a
 * count, since "2 of 5" helps nobody standing at one of the five, and never two of these in a row.
 *
 * Worked out for a lake's launches all together, as whether one needs telling apart turns on the others. The
 * server does it, once, for everything that says a launch's name, so a mark on the map, the list beside it,
 * the report's page and its card can't call one launch two things.
 */

import { compassSideLabel, type LaunchLandmark, landmarkLaunchLabel, nearLaunch } from './access';
import { haversineMeters, type LatLng } from './geometry';
import { wayFrom } from './hazardApart';
import { DEFAULT_PUTIN_MERGE_METERS } from './putIn';

/** A launch or a lot, and what its lake holds that could name it. */
export interface PinToName {
  id: string;
  coord: LatLng;
  /** Its own name, where somebody gave it one. */
  name?: string | undefined;
  /** The bay it's in, unless that's most of a big lake ({@link BAY_NAMES_MAX_SQM}). */
  bay?: string | undefined;
  /** The town it's in, on a lake in more than one. */
  town?: string | undefined;
}

export interface LaunchToName extends PinToName {
  /** Set by staff, whose word goes over what was imported beside it. */
  official?: boolean | undefined;
  /** Known only from a report, and not from the map data. */
  derived?: boolean | undefined;
  /** Whether there's a lot people walk to it from, and what that's called. */
  hasLot?: boolean | undefined;
  lot?: string | undefined;
}

/** What a lake has to name its launches by. */
export interface PlacesToNameBy {
  landmarks: readonly LaunchLandmark[];
  interiorPoint: LatLng | undefined;
  /** The towns the lake is in, which are nowhere on it in particular. */
  towns?: readonly string[] | undefined;
}

/** A named part of a lake bigger than this is no bay: Champlain's "Broad Lake" has forty launches on it. */
export const BAY_NAMES_MAX_SQM = 50_000_000;

/** How far off a place can be and still be what one of several launches is *by*: half a mile. */
export const LAUNCH_BY_M = 800;

/** How much farther out one of two has to be to be called so, in "north" and "far north". */
const FARTHER_M = 150;

type Noun = 'launch' | 'parking';

const clean = (words: string | undefined): string | undefined => words?.trim() || undefined;
const key = (words: string | undefined): string =>
  (words ?? '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const says = (words: string, place: string): boolean =>
  ` ${key(words)} `.includes(` ${key(place)} `);

/** What one is called before the others are looked at. */
function called(pin: PinToName, places: PlacesToNameBy, noun: Noun): string | undefined {
  const own = clean(pin.name);
  if (own !== undefined) return own;
  const at = (place: string) => (key(place).endsWith(noun) ? place : `${place} ${noun}`);
  const bay = clean(pin.bay);
  if (bay !== undefined) return at(bay);
  if (noun === 'launch') {
    const place = landmarkLaunchLabel(pin.coord, places.landmarks);
    if (place !== null) return place;
  } else {
    const place = nearLaunch(pin.coord, places.landmarks);
    if (place !== null) return at(place.name.trim());
  }
  const town = clean(pin.town);
  if (town !== undefined) return at(town);
  if (places.interiorPoint === undefined) return noun === 'launch' ? undefined : ONE_LOT;
  return compassSideLabel(pin.coord, places.interiorPoint).replace(/launch$/, noun);
}

/** The only lot with no name of its own, which needs telling from no other. */
export const ONE_LOT = 'Parking lot';

/** What a lot is called, where that says more than that it's one: a sentence has "the lot" for the rest. */
export const lotSaidAs = (called: string | undefined): string | undefined =>
  called === ONE_LOT ? undefined : called;

/** A lot named for being one, as every lot is: "Public Parking", "Boat launch parking lot". */
const ONLY_A_LOT =
  /^(?:(?:the|public|visitor|guest|main|boat|launch|ramp|beach|trail|trailhead|overflow|free|town|trailer|access) )*(?:parking|lot|car park|parking (?:lot|area))$/;

type Near = { name: string; point: LatLng };

/** The nearest named place to each of these that none of the others is nearer to: true of that one alone. */
function placesBy(these: readonly PinToName[], name: string, near: readonly Near[]) {
  const by = new Map<string, { place: string; off: number }>();
  for (const { name: place, point } of near) {
    if (says(name, place)) continue;
    let nearest: { id: string; off: number } | undefined;
    for (const { id, coord } of these) {
      const off = haversineMeters(coord, point);
      if (off <= LAUNCH_BY_M && (nearest === undefined || off < nearest.off)) nearest = { id, off };
    }
    if (nearest === undefined) continue;
    const held = by.get(nearest.id);
    if (held === undefined || nearest.off < held.off)
      by.set(nearest.id, { place: place.trim(), off: nearest.off });
  }
  return by;
}

/** Somewhere that's called something already, which nothing here changes. */
export interface Held {
  name: string;
  coord: LatLng;
}

/**
 * Which way each of `rest` lies from the middle of `all` that are called the same, where that tells it from the
 * others: the rest of these, and `held`, which have the bare name.
 */
function waysOut(
  rest: readonly PinToName[],
  held: readonly PinToName[],
  all: readonly PinToName[],
): Map<string, string> {
  const mean = (of: (pin: PinToName) => number) =>
    all.reduce((sum, p) => sum + of(p), 0) / all.length;
  const middle = { lat: mean((p) => p.coord.lat), lng: mean((p) => p.coord.lng) };
  const words = new Map<string, string>();
  const byWay = new Map<string, { id: string; off: number }[]>();
  for (const { id, coord } of [...rest, ...held]) {
    const way = wayFrom(middle, coord);
    byWay.set(way, [...(byWay.get(way) ?? []), { id, off: haversineMeters(middle, coord) }]);
  }
  for (const [way, those] of byWay) {
    const [near, far, more] = those.sort((a, b) => a.off - b.off);
    if (near === undefined) continue;
    if (far === undefined) words.set(near.id, way);
    else if (more === undefined && far.off - near.off >= FARTHER_M) {
      words.set(near.id, way);
      words.set(far.id, `far ${way}`);
    }
  }
  return words;
}

/**
 * Names for several that would all be called `name`. One that nothing tells from the rest keeps the bare
 * name, which is so of a shore of private docks: the map beside the list is what says which is which there.
 */
function toldApart(
  these: readonly LaunchToName[],
  name: string,
  near: readonly Near[],
  held: readonly Held[],
): Map<string, string> {
  const names = new Map<string, string>();
  const used = new Set(held.map((one) => key(one.name)));
  // Those that have this name already count for where each is, and keep it.
  const others = held
    .filter((one) => key(one.name) === key(name))
    .map(({ coord }, i) => ({ id: `held:${i}`, coord }));
  const all = [...these, ...others];
  const asked = new Set(these.map(({ id }) => id));
  const give = (id: string, words: string) => {
    if (!asked.has(id) || names.has(id) || used.has(key(words))) return;
    used.add(key(words));
    names.set(id, words);
  };
  const plain = name.replace(/ (?:launch|parking)$/, '');
  const lots = these.map((pin) => key(pin.lot));
  for (const [i, { id, lot }] of these.entries()) {
    const said = clean(lot);
    if (said === undefined || ONLY_A_LOT.test(key(said)) || says(said, plain)) continue;
    if (lots.indexOf(key(said)) === i && lots.lastIndexOf(key(said)) === i)
      give(id, `${name}, by ${said}`);
  }
  for (const [id, { place }] of placesBy(all, name, near)) give(id, `${name}, by ${place}`);
  const rest = these.filter(({ id }) => !names.has(id));
  for (const [id, way] of waysOut(rest, others, all)) give(id, `${name}, ${way}`);
  for (const { id } of these) if (!names.has(id)) names.set(id, name);
  return names;
}

/** What a launch can be *by*. Not an island, which is across the water, nor a town the whole lake is in. */
function nearPlaces(pins: readonly PinToName[], places: PlacesToNameBy): Near[] {
  const { landmarks } = places;
  const towns = new Set((places.towns ?? []).map(key));
  return [
    ...landmarks.filter(
      ({ kind, name }) => kind !== 'island' && !(kind === 'settlement' && towns.has(key(name))),
    ),
    ...pins.flatMap(({ name, coord }) => {
      const own = clean(name);
      return own === undefined ? [] : [{ name: own, point: coord }];
    }),
  ];
}

function namesOf(
  pins: readonly LaunchToName[],
  places: PlacesToNameBy,
  noun: Noun,
  near: readonly Near[],
  held: readonly Held[] = [],
): Map<string, string> {
  const alike = new Map<string, LaunchToName[]>();
  for (const pin of pins) {
    const name = called(pin, places, noun);
    if (name !== undefined) alike.set(name, [...(alike.get(name) ?? []), pin]);
  }
  const taken = new Set(held.map(({ name }) => key(name)));
  const names = new Map<string, string>();
  for (const [name, these] of alike) {
    const [one, another] = these;
    if (one !== undefined && another === undefined && !taken.has(key(name)))
      names.set(one.id, name);
    else for (const [id, words] of toldApart(these, name, near, held)) names.set(id, words);
  }
  // A town's whole shore of launches, and no telling them apart by it: the side of the lake says more. Only
  // once every other has its name, or one of these could be given another's.
  for (const [name, these] of alike) {
    const same = these.filter((pin) => pin.town !== undefined && names.get(pin.id) === name);
    if (same.length < 2) continue;
    const said = pins.flatMap(({ id, coord }) => {
      const has = names.get(id);
      return has === undefined ? [] : [{ name: has, coord }];
    });
    const bySide = same.map(({ town: _, ...pin }) => pin);
    for (const [id, words] of namesOf(bySide, places, noun, near, [...held, ...said]))
      names.set(id, words);
  }
  return names;
}

/**
 * **Which launches are one place to get on**, each by the id of the one that stands for it: a marina's docks
 * are a dozen launches yards apart, and no name tells one from the next. As near as the map has always taken
 * for one (`DEFAULT_PUTIN_MERGE_METERS`).
 *
 * One that staff set stands for what was imported beside it. Two with names of their own are two places,
 * however near. Else the one with a name stands for it, then one with a lot, then one on the map data over one
 * only reports told of, then by id: the same one whatever order they're read in.
 */
export function launchPlaces(
  launches: readonly Pick<
    LaunchToName,
    'id' | 'coord' | 'name' | 'official' | 'hasLot' | 'derived'
  >[],
): Map<string, string> {
  type Row = (typeof launches)[number];
  const rank = (l: Row) =>
    l.official ? 0 : clean(l.name) !== undefined ? 1 : l.hasLot ? 2 : l.derived ? 4 : 3;
  const kept: Row[] = [];
  const places = new Map<string, string>();
  for (const launch of [...launches].sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : 1))) {
    const own = key(launch.name);
    let at: { id: string; off: number } | undefined;
    for (const one of launch.official ? [] : kept) {
      if (!one.official && own !== '' && key(one.name) !== own) continue;
      const off = haversineMeters(one.coord, launch.coord);
      if (off <= DEFAULT_PUTIN_MERGE_METERS && (at === undefined || off < at.off))
        at = { id: one.id, off };
    }
    if (at === undefined) kept.push(launch);
    places.set(launch.id, at?.id ?? launch.id);
  }
  return places;
}

/** Every launch on a lake by what it's called, those that are one place by one name. */
export function launchNames(
  launches: readonly LaunchToName[],
  places: PlacesToNameBy,
): Map<string, string> {
  const at = launchPlaces(launches);
  const stands = launches
    .filter(({ id }) => at.get(id) === id)
    .map((one) => ({
      ...one,
      // One staff set and never named is called what the launch it took the place of was.
      name:
        clean(one.name) ??
        launches.find((l) => at.get(l.id) === one.id && clean(l.name) !== undefined)?.name,
    }));
  const names = namesOf(stands, places, 'launch', nearPlaces(stands, places));
  for (const { id } of launches) {
    const name = names.get(at.get(id) ?? id);
    if (name !== undefined) names.set(id, name);
  }
  return names;
}

/**
 * The spots where skaters' reports say they got on, which have no launch, by what each is called. `launches`
 * have their names already, and a spot takes none of them: a launch's name can't turn on who posted last.
 */
export function spotNames(
  spots: readonly PinToName[],
  launches: readonly Held[],
  places: PlacesToNameBy,
): Map<string, string> {
  return namesOf(spots, places, 'launch', nearPlaces(spots, places), launches);
}

/** Every lot by what it's called. The only one with no name is "Parking lot", unless one is named that. */
export function parkingNames(
  lots: readonly PinToName[],
  places: PlacesToNameBy,
): Map<string, string> {
  const unnamed = lots.filter(({ name }) => clean(name) === undefined);
  const taken = lots.some(({ name }) => key(name) === key(ONE_LOT));
  const only = unnamed.length === 1 && !taken ? unnamed[0] : undefined;
  return namesOf(
    lots.map((lot) => (lot === only ? { ...lot, name: ONE_LOT } : lot)),
    places,
    'parking',
    nearPlaces(lots, places),
  );
}

/** A launch as the server answers it: `sameAs` is the one that stands for it (`launchPlaces`). */
type ListedLaunch = { id: string; sameAs?: string | undefined; ownThings?: true | undefined };

/**
 * The launches a lake's page lists, and sends a car to: one of each place, and one of the docks beside it only
 * where there's something of its own to show, a photo or a rule posted there.
 */
export const launchesToList = <P extends ListedLaunch>(launches: readonly P[]): P[] =>
  launches.filter((p) => p.sameAs === undefined || p.ownThings === true);

/**
 * The launches a report offers: one of each place. A report that says it got on at one of the docks beside it
 * keeps that one, in the other's place, since the two are called the same.
 */
export function launchesToOffer<P extends ListedLaunch>(
  launches: readonly P[],
  chosenId: string | undefined,
): P[] {
  const chosen = launches.find((p) => p.id === chosenId);
  const instead = chosen?.sameAs;
  return launches.flatMap((p) =>
    p.id === instead && chosen !== undefined
      ? [chosen]
      : p.sameAs === undefined || (p === chosen && !launches.some((l) => l.id === instead))
        ? [p]
        : [],
  );
}
