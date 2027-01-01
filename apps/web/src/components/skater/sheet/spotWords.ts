import {
  COMPASS_WORDS,
  type LatLng,
  nearestLandmark,
  wayFromMiddle,
  whichOfAlike,
} from '@skating/core';
import type { SheetBody } from './useSheetBody';

/** What says where on a lake something is: its named places, and which way is which. */
export type LakePlaces = Pick<SheetBody, 'landmarks' | 'frame'>;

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
export const pinSaid = (name: string, spot: string | null, which?: string): string =>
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

/**
 * Where a lot with no name is, and which of several said alike it is: *near Shakoma Beach*, or *toward the
 * east, the south one*. The words on the chip it was picked by, without the "Parking" every one of them has.
 */
export function lotSpot(
  id: string,
  lots: readonly { id: string; coord: LatLng; name?: string | undefined }[],
  body: LakePlaces | null,
): string | null {
  const unnamed = lots.filter((lot) => !lot.name?.trim());
  const lot = unnamed.find((l) => l.id === id);
  const spot = lot === undefined ? null : spotWords(lot.coord, body);
  if (lot === undefined || spot === null) return null;
  const alike = unnamed.filter((l) => spotWords(l.coord, body) === spot);
  return alike.length < 2 ? spot : `${spot}, ${whichOfAlike(lot, alike)}`;
}
