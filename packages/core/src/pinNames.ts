/**
 * **What a launch or lot is called where several are listed** (D744): its own name, and where it is when
 * another here has the same one. Shared by both apps' report sheets and lake pages, so two launches on one
 * side of a lake never read as one, and the wrong one isn't the one a locked gate is filed at.
 */

import type { LatLng } from './geometry';
import { whichOfAlike } from './hazardApart';
import { nearestLandmark, type SheetLandmark } from './landmarkWhere';
import { type SectorFrame, wayFromMiddle } from './sectorGeometry';
import { COMPASS_WORDS } from './where';

/** What says where on a lake something is: its named places, and which way is which. */
export interface LakePlaces {
  landmarks: readonly Pick<SheetLandmark, 'name' | 'point'>[];
  frame: SectorFrame | null;
}

/**
 * Where a launch or lot is on its lake, in a few words: *near Shakoma Beach*, or which way it lies from
 * the middle. On a laptop the map beside the sheet answers this; on a phone one of four lots all named
 * "Parking" has only its words. They stand on the shore or back from it, so a way is said from off the
 * water too. `null` before the lake's outline is known.
 */
export function spotWords(coord: LatLng, body: LakePlaces | null): string | null {
  if (body === null) return null;
  const near = nearestLandmark(coord, body.landmarks);
  if (near !== null) return `near ${near.name}`;
  if (body.frame === null) return null;
  const sector = wayFromMiddle(body.frame, coord);
  // Which way it lies, not a place at its end: a ridge a little north of center is *toward the north*,
  // and calling it the north end would send someone to the wrong place.
  return sector === 'middle' ? 'near the middle' : `toward the ${COMPASS_WORDS[sector]}`;
}

export type NamedPin = { name: string; coord: LatLng };

/**
 * Where a launch or lot is, beside its own name. `''` where that would only be its name again: the beach a
 * launch is named after is where the launch is, and "Brewster Beach · near Brewster Beach" says nothing. Nor
 * does it of one nobody named, which is called by where it stands (`resolvePutInName`): "Brewster Beach
 * launch", or "South side launch".
 */
export function pinSpot(pin: NamedPin, body: LakePlaces | null): string | null {
  const spot = spotWords(pin.coord, body);
  const name = pin.name.trim().toLowerCase();
  const again = [`near ${name}`, `near ${name.replace(/ launch$/, '')}`];
  const side = /^(\w+) side launch$/.exec(name)?.[1];
  if (side !== undefined) again.push(`toward the ${side}`);
  return spot !== null && again.includes(spot.toLowerCase()) ? '' : spot;
}

/** Its name with where it is, and with which of several said alike it is. */
const pinSaid = (name: string, spot: string | null, which?: string): string =>
  `${name}${spot ? ` · ${spot}` : ''}${which === undefined ? '' : `, ${which}`}`;

/**
 * A launch or lot's name for a chip: its own name, and where it is when another one here is named the
 * same. Two of a name near the same place, or on a lake with nothing to say where they are by, are told apart by
 * which way each lies from the rest of them.
 */
export function pinWords(
  pin: NamedPin,
  among: readonly NamedPin[],
  body: LakePlaces | null,
): string {
  const namesakes = among.filter((p) => p.name === pin.name);
  if (namesakes.length < 2) return pin.name;
  if (body === null) return pin.name;
  const spot = pinSpot(pin, body);
  const alike = namesakes.filter((p) => pinSpot(p, body) === spot);
  return pinSaid(pin.name, spot, alike.length < 2 ? undefined : whichOfAlike(pin, alike));
}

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
