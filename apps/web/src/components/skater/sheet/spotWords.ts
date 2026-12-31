import { COMPASS_WORDS, type LatLng, nearestLandmark, sectorAt } from '@skating/core';
import type { SheetBody } from './useSheetBody';

/**
 * Where a known mark is on its lake, in a few words: *near Shakoma Beach*, or which way it lies from
 * the middle. On a laptop the map beside the sheet answers this; on a phone a hazard, or one of four lots
 * all named "Parking", has only its words.
 *
 * **Where, and nothing else** (D3): never what a hazard was like, how old it is or whether it is
 * still there. `null` before the lake's outline is known.
 */
export function spotWords(coord: LatLng, body: SheetBody | null): string | null {
  if (body === null) return null;
  const near = nearestLandmark(coord, body.landmarks);
  if (near !== null) return `near ${near.name}`;
  if (body.frame === null) return null;
  const sector = sectorAt(body.frame, coord);
  // Which way it lies, not a place at its end: a ridge a little north of center is *toward the north*,
  // and calling it the north end would send someone to the wrong place.
  return sector === 'middle' ? 'near the middle' : `toward the ${COMPASS_WORDS[sector]}`;
}

type NamedPin = { name: string; coord: LatLng };

/**
 * A launch or lot's name for a chip: its own name, and where it is when another one here is named the
 * same. Two of a name near the same place are told apart by which way each lies from the rest of them.
 */
export function pinWords(
  pin: NamedPin,
  among: readonly NamedPin[],
  body: SheetBody | null,
): string {
  const namesakes = among.filter((p) => p.name === pin.name);
  if (namesakes.length < 2) return pin.name;
  const spot = spotWords(pin.coord, body);
  if (spot === null) return pin.name;
  const words = `${pin.name} · ${spot}`;
  const alike = namesakes.filter((p) => spotWords(p.coord, body) === spot);
  return alike.length < 2 ? words : `${words}, ${whichOfThem(pin, alike)}`;
}

/** "the north one" while each lies its own way from their middle, else its place among them, north to south. */
function whichOfThem(pin: NamedPin, alike: readonly NamedPin[]): string {
  const mean = (of: (p: NamedPin) => number) =>
    alike.reduce((sum, p) => sum + of(p), 0) / alike.length;
  const lat = mean((p) => p.coord.lat);
  const lng = mean((p) => p.coord.lng);
  const way = (p: NamedPin): string => {
    const east = (p.coord.lng - lng) * Math.cos((lat * Math.PI) / 180);
    const turn = Math.atan2(east, p.coord.lat - lat) / (Math.PI / 4);
    return EIGHT_WAYS[(Math.round(turn) + 8) % 8] as string;
  };
  if (new Set(alike.map(way)).size === alike.length) return `the ${way(pin)} one`;
  const order = [...alike].sort((a, b) => b.coord.lat - a.coord.lat || a.coord.lng - b.coord.lng);
  const place = order.findIndex(
    ({ coord }) => coord.lat === pin.coord.lat && coord.lng === pin.coord.lng,
  );
  return `${place + 1} of ${alike.length}`;
}

const EIGHT_WAYS = [
  'north',
  'northeast',
  'east',
  'southeast',
  'south',
  'southwest',
  'west',
  'northwest',
];
