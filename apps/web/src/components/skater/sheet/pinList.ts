import {
  haversineMeters,
  keepOrder,
  type LatLng,
  type NearPlace,
  nearestFirst,
  whichOfAlike,
} from '@skating/core';
import { type LakePlaces, type NamedPin, pinSaid, pinSpot } from './spotWords';
import type { SheetAccessPoint, SheetBody } from './useSheetBody';

/** How many launches or lots are named before the rest are asked for. */
export const PIN_HANDFUL = 6;
/** How many more come with each press of *More*. */
export const PINS_MORE = 12;

/** A town is near a launch further off than a point or a beach is. */
const NEAR_TOWN_M = 8000;
const NEAR_PLACE_M = 2000;

/**
 * Everywhere on a lake a report can say somebody got on: its launches, then the spots it has no launch at
 * (`unlistedPutIns`). The list, the map beside it and the map over it all read this, so none of them offers
 * what the others leave out.
 */
export const putInPins = (body: Pick<SheetBody, 'putIns' | 'spots'> | null): SheetAccessPoint[] =>
  body === null ? [] : [...body.putIns, ...(body.spots ?? [])];

function by<T, K>(items: readonly T[], of: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = of(item);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [item]);
    else group.push(item);
  }
  return groups;
}

/**
 * Every launch or lot on a lake by the name its chip has, and its card on the lake's page: its own, and where it is when another here is
 * named the same. Worked out for all of them at once, since each has to be read against the others.
 */
export function pinNames(
  pins: readonly (NamedPin & { id: string })[],
  body: LakePlaces | null,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const [name, namesakes] of by(pins, (p) => p.name)) {
    if (namesakes.length < 2) {
      for (const pin of namesakes) names.set(pin.id, name);
      continue;
    }
    for (const [spot, alike] of by(namesakes, (p) => pinSpot(p, body))) {
      // Before its lake is in there's only the name: words that changed under a finger would mean another.
      const told = body !== null && alike.length > 1;
      for (const pin of alike)
        names.set(pin.id, pinSaid(name, spot, told ? whichOfAlike(pin, alike) : undefined));
    }
  }
  return names;
}

/**
 * The order to name them in, and how many: what's on the screen already where it is, then the rest, nearest
 * first. The likeliest few by somewhere they've said since are named as well, after what was there: a lot
 * that moved up when the launch was chosen would be under a finger that meant another.
 */
export function settlePins<T extends { id: string; coord: LatLng }>(
  pins: readonly T[],
  near: NearPlace | undefined,
  shown: readonly string[],
): { ordered: T[]; count: number } {
  const nearest = nearestFirst(pins, near, (p) => p.coord);
  const byId = new Map(nearest.map((p) => [p.id, p]));
  const still = shown.filter((id) => byId.has(id));
  const likely = nearest.slice(0, PIN_HANDFUL).map((p) => p.id);
  const ordered = keepOrder(still, [...likely, ...byId.keys()]);
  return {
    ordered: ordered.flatMap((id) => byId.get(id) ?? []),
    count: keepOrder(still, likely).length,
  };
}

/** What `whichOfAlike` says when a direction tells them apart, and not a place in a row ("2 of 4"). */
const TOLD_BY_WAY = /, the [a-z]+ one$/;

/**
 * The ones that those shown are told apart from. "The southwest one" with no other in sight reads as if
 * there were only the one, so its fellows come with it, after the rest so none of them moves.
 */
function pinsAlike<T extends { id: string }>(
  shown: readonly T[],
  ordered: readonly T[],
  names: ReadonlyMap<string, string>,
): T[] {
  const told = (p: T) => {
    const name = names.get(p.id) ?? '';
    return TOLD_BY_WAY.test(name) ? name.replace(TOLD_BY_WAY, '') : null;
  };
  const groups = new Set(shown.map(told));
  return ordered.filter((p) => !shown.includes(p) && told(p) !== null && groups.has(told(p)));
}

/**
 * The first so many of what's found, then whatever those are told apart from, then the one they've chosen
 * wherever it is: always last, so choosing moves none of the rest.
 */
export function pinsShown<T extends { id: string }>(
  found: readonly T[],
  count: number,
  chosenId: string | undefined,
  { ordered, names }: { ordered: readonly T[]; names: ReadonlyMap<string, string> },
): T[] {
  const first = found.slice(0, count);
  const shown = [...first, ...pinsAlike(first, ordered, names)];
  const chosen = ordered.find((p) => p.id === chosenId);
  return chosen === undefined || shown.includes(chosen) ? shown : [...shown, chosen];
}

const plain = (words: string) =>
  words
    .normalize('NFD')
    .replace(/[\u0300-\u036f’']/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * The ones a search means: by their own names, by the bay they're in, or by a town, beach, or point near
 * them. In the order they were given, those by name first.
 */
export function pinsNamed<T extends SheetAccessPoint>(
  ordered: readonly T[],
  names: ReadonlyMap<string, string>,
  body: SheetBody | null,
  search: string,
): T[] {
  const term = plain(search);
  if (term === '') return [...ordered];
  const says = (words: string) => ` ${plain(words)}`.includes(` ${term}`);
  const places = (body?.landmarks ?? []).filter((l) => [l.name, ...l.aliases].some(says));
  const bays = (body?.bays ?? []).filter((b) => b.bbox !== undefined && says(b.name));
  const byName = ordered.filter((p) => says(names.get(p.id) ?? p.name));
  const byPlace = ordered.filter(
    ({ coord }) =>
      places.some(
        (l) =>
          haversineMeters(coord, l.point) <= (l.kind === 'settlement' ? NEAR_TOWN_M : NEAR_PLACE_M),
      ) ||
      bays.some(
        ({ bbox: b }) =>
          b !== undefined &&
          coord.lat >= b.minLat &&
          coord.lat <= b.maxLat &&
          coord.lng >= b.minLng &&
          coord.lng <= b.maxLng,
      ),
  );
  return [...byName, ...byPlace.filter((p) => !byName.includes(p))];
}
