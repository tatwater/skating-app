/**
 * **Which of a lake's hazards the report sheet asks about, and in what order.** *Did you see any of these?*
 * asks about other people's hazards, and one press answers: so a row that moves while somebody is looking at
 * the sheet puts an answer they never gave under their finger, *Fully healed* among them.
 *
 * The rule is the whole of this file. **The list is settled when it's first looked at, and a row that has been
 * shown never moves past another.** Nothing said on the sheet since changes it (a launch, a lot, a time), and
 * neither does the lake answering again. What has to come in after that comes in at the end.
 */

import { type BBox, haversineMeters, type LatLng } from './geometry';

/** How many hazards are asked about when there's no track to say which ones they went past. */
export const OFFERED_HAZARDS_MAX = 8;

/** `shown` as it was, then whatever of `wanted` isn't in it, in the order it's given. */
export function keepOrder(shown: readonly string[], wanted: readonly string[]): string[] {
  return [...new Set([...shown, ...wanted])];
}

/** The nearest to `near` first, a handful; as the lake lists them where there's nowhere to go by. */
export function nearestHazards(
  hazards: readonly { id: string; bbox: BBox }[],
  near: LatLng | undefined,
): string[] {
  const from = ({ minLat, maxLat, minLng, maxLng }: BBox) =>
    near === undefined
      ? 0
      : haversineMeters(near, { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 });
  return hazards
    .map(({ id, bbox }) => ({ id, meters: from(bbox) }))
    .sort((a, b) => a.meters - b.meters)
    .slice(0, OFFERED_HAZARDS_MAX)
    .map(({ id }) => id);
}

/** What has been shown of the list so far. */
export interface OfferedList {
  /** Every row there has been, in the order they came in: one off the map for now keeps its place. */
  shown: readonly string[];
  /** Where the list on screen was settled from. Absent while nobody is looking at one. */
  from?: { near: LatLng | undefined };
}

export const NOTHING_OFFERED: OfferedList = { shown: [] };

/** What the sheet knows now that a list goes by. */
export interface OfferedFacts {
  /** The section is open, so what's in it can be seen and pressed. */
  open: boolean;
  /** Every hazard on the map: a row that has been shown is there for as long as its hazard is. */
  up: readonly string[];
  /** Other people's, which are the ones to ask about. */
  hazards: readonly { id: string; bbox: BBox }[];
  /** The ones their track went past, the closest first; with any, these are what's asked about. */
  passed: readonly string[];
  /** The ones this report has an answer for, wherever on the sheet it was given. */
  answered: readonly string[];
  /** Where the report has them getting on, or the lake's middle. */
  near: LatLng | undefined;
}

/**
 * The rows to show now, and what to remember of them. While the section is open it goes by where the report
 * was when it was opened, so choosing a launch changes nothing on the screen; opened again, the ones by the
 * launch are there, after the rest.
 */
export function offeredHazards(
  before: OfferedList,
  { open, up, hazards, passed, answered, near }: OfferedFacts,
): { rows: string[]; list: OfferedList } {
  const from = (open && before.from) || { near };
  const wanted = passed.length > 0 ? passed : nearestHazards(hazards, from.near);
  const rows = keepOrder(before.shown, [...wanted, ...answered]).filter((id) => up.includes(id));
  if (open && rows.length > 0)
    return { rows, list: { shown: keepOrder(before.shown, rows), from } };
  return { rows, list: { shown: before.shown } };
}
