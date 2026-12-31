import { COMPASS_WORDS, type LatLng, nearestLandmark, sectorAt, whichOfAlike } from '@skating/core';
import type { SheetBody } from './useSheetBody';

/** What says where on a lake something is: its named places, and which way is which. */
export type LakePlaces = Pick<SheetBody, 'landmarks' | 'frame'>;

/**
 * Where a known mark is on its lake, in a few words: *near Shakoma Beach*, or which way it lies from
 * the middle. On a laptop the map beside the sheet answers this; on a phone a hazard, or one of four lots
 * all named "Parking", has only its words.
 *
 * **Where, and nothing else** (D3): never what a hazard was like, how old it is or whether it is
 * still there. `null` before the lake's outline is known.
 */
export function spotWords(coord: LatLng, body: LakePlaces | null): string | null {
  if (body === null) return null;
  const near = nearestLandmark(coord, body.landmarks);
  if (near !== null) return `near ${near.name}`;
  if (body.frame === null) return null;
  const sector = sectorAt(body.frame, coord);
  // Which way it lies, not a place at its end: a ridge a little north of center is *toward the north*,
  // and calling it the north end would send someone to the wrong place.
  return sector === 'middle' ? 'near the middle' : `toward the ${COMPASS_WORDS[sector]}`;
}

export type NamedPin = { name: string; coord: LatLng };

/**
 * A launch or lot's name for a chip: its own name, and where it is when another one here is named the
 * same. Two of a name near the same place are told apart by which way each lies from the rest of them.
 */
export function pinWords(
  pin: NamedPin,
  among: readonly NamedPin[],
  body: LakePlaces | null,
): string {
  const namesakes = among.filter((p) => p.name === pin.name);
  if (namesakes.length < 2) return pin.name;
  const spot = spotWords(pin.coord, body);
  if (spot === null) return pin.name;
  const words = `${pin.name} · ${spot}`;
  const alike = namesakes.filter((p) => spotWords(p.coord, body) === spot);
  return alike.length < 2 ? words : `${words}, ${whichOfAlike(pin, alike)}`;
}
