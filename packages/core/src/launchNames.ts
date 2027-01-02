/**
 * **What every launch and lot on a lake is called** (D756). Its own name, where it has one. Else the bay it's
 * in ("Alton Bay launch"), the place it stands at ("Sandy Point launch"), the town it's in where the lake has
 * more than one ("Wolfeboro launch"), or its side of the lake ("South side launch"), in that order.
 *
 * Two that would be called the same are told apart by what's near each and has a name: the lot it's walked to
 * from, else the nearest place none of the others is nearer to ("Meredith Bay launch, by Church Landing"). Else
 * by the way it lies from the others, in a bay or a town ("Roberts Cove launch, southeast") and never on a side
 * of the lake, which is a way already. Else by how many along it is from a place with a name ("Second launch
 * west of Downing's Landing"). That last is as somebody would count them from there. "2 of 5" has nowhere to
 * count from, and is never said. **No two launches of a lake have one name**, and no two lots.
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

const ORDINALS =
  'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth'.split(' ');

/** How every name made here starts that's a description. Nobody's own name for a launch does, but by chance. */
const DESCRIBED = new RegExp(
  `^(?:parking lot\\b|(?:(?:north|south)(?:east|west)?|east|west) side (?:launch|parking|spot)\\b|(?:${ORDINALS.join('|')}|\\d+(?:st|nd|rd|th)) (?:launch|lot|spot) (?:(?:north|south|east|west)+ of|from the) )`,
  'i',
);

/**
 * A name in the middle of a sentence: "put in at **the south side launch**", "park at **the second lot west of
 * Doe Point**". One named for a place keeps its capital and has no "the", and so does a name of its own.
 */
export const midSentence = (called: string): string =>
  DESCRIBED.test(called) ? `the ${called.charAt(0).toLowerCase()}${called.slice(1)}` : called;

/** What a lot is called, where that says more than that it's one: a sentence has "the lot" for the rest. */
export const lotSaidAs = (called: string | undefined): string | undefined =>
  called === ONE_LOT ? undefined : called;

/** A lot named for being one, as every lot is: "Public Parking", "Boat launch parking lot". */
const ONLY_A_LOT =
  /^(?:(?:the|public|visitor|guest|main|boat|launch|ramp|beach|trail|trailhead|overflow|free|town|trailer|access) )*(?:parking|lot|car park|parking (?:lot|area))$/;

type Near = { name: string; point: LatLng; island?: boolean };

/** The nearest named place to each of these that none of the others is nearer to: true of that one alone. */
function placesBy(these: readonly PinToName[], name: string, near: readonly Near[]) {
  const by = new Map<string, { place: string; off: number }>();
  for (const { name: place, point, island } of near) {
    if (island || says(name, place)) continue;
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

/** One nearer the middle than this share of the way to the farthest is in the middle, and lies no way from it. */
const IN_THE_MIDDLE = 0.25;

/** Which way each of `rest` lies from the middle of `all` that are called the same, where no other lies that way. */
function waysOut(
  rest: readonly PinToName[],
  held: readonly PinToName[],
  all: readonly PinToName[],
): Map<string, string> {
  const mean = (of: (pin: PinToName) => number) =>
    all.reduce((sum, p) => sum + of(p), 0) / all.length;
  const middle = { lat: mean((p) => p.coord.lat), lng: mean((p) => p.coord.lng) };
  const farthest = Math.max(...all.map(({ coord }) => haversineMeters(middle, coord)));
  const byWay = new Map<string, string[]>();
  for (const { id, coord } of [...rest, ...held]) {
    if (haversineMeters(middle, coord) < IN_THE_MIDDLE * farthest) continue;
    const way = wayFrom(middle, coord);
    byWay.set(way, [...(byWay.get(way) ?? []), id]);
  }
  return new Map(
    [...byWay].flatMap(([way, [id, another]]) =>
      id === undefined || another !== undefined ? [] : [[id, way] as const],
    ),
  );
}

/** "third", and "21st" past what's said in words. */
const ordinal = (n: number): string =>
  ORDINALS[n - 1] ??
  `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? 'th'}`;

/** How many of the nearest places one is counted from: each is every launch of the lake over again. */
const PLACES_COUNTED_FROM = 40;

/** Past this many along from a place is a lot to count, so one farther off is looked for first. */
const COUNTED_EASILY = 3;

/**
 * **Where one comes in the row of them**, from a place with a name: "second launch west of Downing's Landing",
 * which is how somebody would say it standing there. It counts every one on the lake, those with names too, or
 * it would send somebody past one they can see. From the nearest place it's one of the first few from, and an
 * island only where nothing ashore will do; with no named place at all, from the nearer end of the row.
 *
 * No two can be given the same: one is so many along, that way, from any one place, and a name is one place.
 */
class Row {
  private readonly counted = new Map<Near, ReadonlyMap<string, { n: number; way: string }>>();
  private readonly from: readonly Near[];

  constructor(
    private readonly pins: readonly PinToName[],
    near: readonly Near[],
    readonly what: 'launch' | 'lot' | 'spot',
  ) {
    // "West of Boat Ramp" says nothing on a lake with one at each end.
    const places = new Map<string, LatLng[]>();
    for (const { name, point } of near)
      places.set(key(name), [...(places.get(key(name)) ?? []), point]);
    const from = new Map<string, Near>();
    for (const place of near) {
      const all = places.get(key(place.name)) ?? [];
      // A landmark and the launch named for it are one place, and it's the launch: counting from both could
      // give two launches the same words, and from the landmark the launch itself would be the first.
      if (all.every((other) => haversineMeters(other, place.point) <= LAUNCH_BY_M))
        from.set(key(place.name), place);
    }
    this.from = [...from.values()];
  }

  /** Is there a place here with a name to count from? */
  get counts(): boolean {
    return this.from.length > 0;
  }

  /** How many along each of the row is from a place, on its own way from there. */
  private along(place: Near) {
    const held = this.counted.get(place);
    if (held !== undefined) return held;
    const sofar = new Map<string, number>();
    const counted = new Map<string, { n: number; way: string }>();
    const out = this.pins.map(({ id, coord }) => ({
      id,
      coord,
      off: haversineMeters(place.point, coord),
    }));
    for (const { id, coord, off } of out.sort((x, y) => x.off - y.off || (x.id < y.id ? -1 : 1))) {
      if (off === 0) continue;
      const way = wayFrom(place.point, coord);
      const n = (sofar.get(way) ?? 0) + 1;
      sofar.set(way, n);
      counted.set(id, { n, way });
    }
    this.counted.set(place, counted);
    return counted;
  }

  words(pin: PinToName, used: (words: string) => boolean): string {
    const nearest = this.from
      .map((place) => ({ place, off: haversineMeters(place.point, pin.coord) }))
      .sort((a, b) => a.off - b.off)
      .slice(0, PLACES_COUNTED_FROM);
    let best: { words: string; rank: number } | undefined;
    for (const { place } of nearest) {
      const at = this.along(place).get(pin.id);
      if (at === undefined) continue;
      const rank = at.n > COUNTED_EASILY ? at.n : place.island ? 1 : 0;
      if (best !== undefined && rank >= best.rank) continue;
      const words = `${ordinal(at.n)} ${this.what} ${at.way} of ${place.name.trim()}`;
      if (!used(words)) best = { words, rank };
      // The nearest of those ashore that it's one of the first few from.
      if (best?.rank === 0) break;
    }
    return best?.words ?? this.fromAnEnd(pin);
  }

  private fromAnEnd(pin: PinToName): string {
    const spread = (of: (pin: PinToName) => number) => {
      const all = this.pins.map(of);
      return Math.max(...all) - Math.min(...all);
    };
    const lat = (p: PinToName) => p.coord.lat;
    const lng = (p: PinToName) => p.coord.lng;
    const narrowing = Math.cos(((this.pins[0]?.coord.lat ?? 0) * Math.PI) / 180);
    const tall = spread(lat) >= spread(lng) * narrowing;
    const of = tall ? lat : lng;
    const under = this.pins.filter(
      (p) => of(p) < of(pin) || (of(p) === of(pin) && p.id < pin.id),
    ).length;
    const over = this.pins.length - 1 - under;
    const [low, high] = tall ? ['south', 'north'] : ['west', 'east'];
    return under < over
      ? `${ordinal(under + 1)} ${this.what} from the ${low}`
      : `${ordinal(over + 1)} ${this.what} from the ${high}`;
  }
}

/** Names for several that would all be called `name`: none of them one that's in `used`, where each goes as it's given. */
function toldApart(
  these: readonly LaunchToName[],
  name: string,
  by: Naming,
  held: readonly Held[],
  used: Set<string>,
): Map<string, string> {
  const { near, row } = by;
  const names = new Map<string, string>();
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
  // The one spot from reports where a launch has the name already, and nothing near to count from.
  const [spot, another] = rest;
  if (row.what === 'spot' && spot !== undefined && another === undefined && !row.counts)
    give(spot.id, `${plain} spot`);
  // A side of the lake is a way already: "South side launch, north" is nowhere anyone could find.
  if (!/ side (?:launch|parking)$/.test(name))
    for (const [id, way] of waysOut(rest, others, all)) give(id, `${name}, ${way}`);
  for (const pin of rest) {
    if (names.has(pin.id)) continue;
    // One with a name of its own keeps it in front, where the rest are where they are and no more.
    const whole = (words: string) =>
      clean(pin.name) !== undefined
        ? `${name}, ${words}`
        : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
    give(pin.id, whole(row.words(pin, (words) => used.has(key(whole(words))))));
    // Only where somebody named another of them these very words.
    if (!names.has(pin.id)) names.set(pin.id, name);
  }
  return names;
}

/**
 * What's near with a name. Never a town the whole lake is in, which is nowhere on it. An island is marked, as
 * nothing ashore is *by* one: it's across the water.
 */
function nearPlaces(pins: readonly PinToName[], places: PlacesToNameBy): Near[] {
  const towns = new Set((places.towns ?? []).map(key));
  const own = pins.map(({ name }) => key(name));
  return [
    ...places.landmarks
      .filter(({ kind, name }) => !(kind === 'settlement' && towns.has(key(name))))
      .map(({ name, point, kind }) => ({ name, point, island: kind === 'island' })),
    // Nor one of two that have the same name.
    ...pins.flatMap(({ name, coord }, i) =>
      own[i] === '' || own.indexOf(own[i] ?? '') !== own.lastIndexOf(own[i] ?? '')
        ? []
        : [{ name: clean(name) as string, point: coord }],
    ),
  ];
}

/** What there is to name by on one lake: its places, and what's being named, in a row. */
interface Naming {
  noun: Noun;
  near: readonly Near[];
  row: Row;
}

function namesOf(
  pins: readonly LaunchToName[],
  places: PlacesToNameBy,
  by: Naming,
  held: readonly Held[] = [],
): Map<string, string> {
  // "Boat launch" and "Boat Launch" are one name to anybody reading them.
  const alike = new Map<string, { name: string; these: LaunchToName[] }>();
  for (const pin of pins) {
    const name = called(pin, places, by.noun);
    if (name === undefined) continue;
    const same = alike.get(key(name));
    if (same === undefined) alike.set(key(name), { name, these: [pin] });
    else same.these.push(pin);
  }
  const used = new Set(held.map(({ name }) => key(name)));
  const names = new Map<string, string>();
  const shared: { name: string; these: LaunchToName[] }[] = [];
  for (const [words, { name, these }] of alike) {
    const [one, another] = these;
    if (one === undefined || another !== undefined || used.has(words)) shared.push({ name, these });
    else {
      names.set(one.id, name);
      used.add(words);
    }
  }
  for (const { name, these } of shared)
    for (const [id, words] of toldApart(these, name, by, held, used)) names.set(id, words);
  return names;
}

/**
 * Which launch is the more use to somebody looking for one: what staff set, then one with a name, then one with
 * a lot, then one on the map data over one only reports told of. It settles which of a row of docks stands for
 * the rest, and which are listed where a lake has more than one answer holds.
 */
export const launchRank = (
  l: Pick<LaunchToName, 'name' | 'official' | 'hasLot' | 'derived'>,
): number => (l.official ? 0 : clean(l.name) !== undefined ? 1 : l.hasLot ? 2 : l.derived ? 4 : 3);

/**
 * **Which launches are one place to get on**, each by the id of the one that stands for it: a marina's docks
 * are a dozen launches yards apart, and no name tells one from the next. As near as the map has always taken
 * for one (`DEFAULT_PUTIN_MERGE_METERS`).
 *
 * One that staff set stands for what was imported beside it. Two with names of their own are two places,
 * however near. Else the one of most use stands for it ({@link launchRank}), then by id: the same one whatever
 * order they're read in.
 */
export function launchPlaces(
  launches: readonly Pick<
    LaunchToName,
    'id' | 'coord' | 'name' | 'official' | 'hasLot' | 'derived'
  >[],
): Map<string, string> {
  const kept: (typeof launches)[number][] = [];
  const places = new Map<string, string>();
  for (const launch of [...launches].sort(
    (a, b) => launchRank(a) - launchRank(b) || (a.id < b.id ? -1 : 1),
  )) {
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
  const near = nearPlaces(stands, places);
  const names = namesOf(stands, places, {
    noun: 'launch',
    near,
    row: new Row(stands, near, 'launch'),
  });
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
  const near = nearPlaces(spots, places);
  const by = { noun: 'launch', near, row: new Row(spots, near, 'spot') } as const;
  return namesOf(spots, places, by, launches);
}

/** Every lot by what it's called. The only one with no name is "Parking lot", unless one is named that. */
export function parkingNames(
  lots: readonly PinToName[],
  places: PlacesToNameBy,
): Map<string, string> {
  const unnamed = lots.filter(({ name }) => clean(name) === undefined);
  const taken = lots.some(({ name }) => key(name) === key(ONE_LOT));
  const only = unnamed.length === 1 && !taken ? unnamed[0] : undefined;
  const near = nearPlaces(lots, places);
  return namesOf(
    lots.map((lot) => (lot === only ? { ...lot, name: ONE_LOT } : lot)),
    places,
    { noun: 'parking', near, row: new Row(lots, near, 'lot') },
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

/**
 * The launch a report says it got on at, where the lake's answer has no room for it: as the map marks it. With it
 * left out of the form, the question read as never answered.
 */
export function launchOffTheList<M extends { id?: string | undefined }>(
  marks: readonly M[] | undefined,
  launches: readonly { id: string }[],
  chosenId: string | undefined,
): (M & { id: string }) | undefined {
  if (chosenId === undefined || launches.some((p) => p.id === chosenId)) return undefined;
  return marks?.find((m): m is M & { id: string } => m.id === chosenId);
}

/**
 * Said where a launch's name stands for more than one: launches a few steps apart are one place (`launchPlaces`),
 * and one of them with a card of its own says which place it's one of.
 */
export const launchesHereWords = ({
  launchesHere,
  sameAs,
}: {
  launchesHere?: number | undefined;
  sameAs?: string | undefined;
}): string | undefined =>
  launchesHere === undefined
    ? undefined
    : sameAs === undefined
      ? `${launchesHere} launches here`
      : `One of ${launchesHere} launches here`;

/** Over a lake's launches, where it has more than one answer holds (`accessForBody`'s `leftOut`). */
export const launchesOnMapWords = (leftOut: number | undefined): string | undefined =>
  !leftOut
    ? undefined
    : leftOut === 1
      ? '1 more launch is on the map.'
      : `${leftOut} more launches are on the map.`;

/**
 * The same under the launches a report offers. Its own map has only those, so this says what to do instead. The
 * phone lists the nearest few and lights the rest, so there it's of those it doesn't light.
 */
export const launchesNotOfferedWords = (
  leftOut: number | undefined,
  offered: 'listed' | 'lit' = 'listed',
): string | undefined => {
  if (!leftOut) return undefined;
  const [not, then] =
    offered === 'lit' ? ['lit here', 'tap its spot'] : ['in this list', 'its spot on the map'];
  return leftOut === 1
    ? `1 more launch isn’t ${not}. If you got on there, choose “Somewhere else”, then ${then}.`
    : `${leftOut} more launches aren’t ${not}. If you got on at one, choose “Somewhere else”, then ${then}.`;
};
