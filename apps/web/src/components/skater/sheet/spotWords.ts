import { describeWhere, type LatLng, nearestLandmark, sectorAt } from '@skating/core';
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
  // A bearing from the middle of the lake, not a place at its end: a ridge a little north of center
  // is *toward the north*, and calling it the north end would send someone to the wrong place.
  return sector === 'middle'
    ? 'near the middle'
    : `toward the ${describeWhere({ sector }).replace(/ end$/, '')}`;
}

/**
 * A launch or lot's name for a chip with no map beside it: its own name, and where it is when
 * another one here is named the same.
 */
export function pinWords(
  pin: { name: string; coord: LatLng },
  among: readonly { name: string }[],
  body: SheetBody | null,
): string {
  if (among.filter((p) => p.name === pin.name).length < 2) return pin.name;
  const spot = spotWords(pin.coord, body);
  return spot === null ? pin.name : `${pin.name} · ${spot}`;
}
