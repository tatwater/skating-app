import { type LakePlaces, type LatLng, spotWords, whichOfAlike } from '@skating/core';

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
