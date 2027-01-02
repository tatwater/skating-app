/**
 * **Which of a lake's hazards the report sheet asks about, and in what order.** *Did you see any of these?*
 * asks about other people's hazards, and one press answers: so a row that moves while somebody is looking at
 * the sheet puts an answer they never gave under their finger, *Fully healed* among them.
 *
 * The rule is the whole of this file. **The list is settled when it's first looked at, and a row that has been
 * shown never moves past another.** Nothing said on the sheet since changes it (a launch, a lot, a time), and
 * neither does the lake answering again. What has to come in after that comes in at the end, the rest of the
 * lake's too, once they ask for it.
 */

import type { BBox, LatLng } from './geometry';
import { type NearPlace, nearestFirst } from './nearPlace';

/** How many hazards are asked about when there's no track to say which ones they went past. */
export const OFFERED_HAZARDS_MAX = 8;

/** `shown` as it was, then whatever of `wanted` isn't in it, in the order it's given. */
export function keepOrder(shown: readonly string[], wanted: readonly string[]): string[] {
  return [...new Set([...shown, ...wanted])];
}

/** `items` in the order `shown` has them, and whatever it hasn't at the end, as they're given. */
export function inShownOrder<T>(
  items: readonly T[],
  shown: readonly string[],
  idOf: (item: T) => string,
): T[] {
  const byId = new Map(items.map((item) => [idOf(item), item]));
  return keepOrder(shown, [...byId.keys()]).flatMap((id) => byId.get(id) ?? []);
}

/** The nearest to `near` first, a handful; as the lake lists them where there's nowhere to go by. */
export function nearestHazards(
  hazards: readonly { id: string; bbox: BBox }[],
  near: NearPlace | undefined,
): string[] {
  return byDistance(hazards, near).slice(0, OFFERED_HAZARDS_MAX);
}

/** All of them, the nearest to `near` first. */
function byDistance(
  hazards: readonly { id: string; bbox: BBox }[],
  near: NearPlace | undefined,
): string[] {
  return nearestFirst(hazards, near, ({ bbox: { minLat, maxLat, minLng, maxLng } }) => ({
    lat: (minLat + maxLat) / 2,
    lng: (minLng + maxLng) / 2,
  })).map(({ id }) => id);
}

/**
 * What the sheet goes by for where they were: a launch by its name if it has one, a spot, the bay they found
 * the lake by, or the lake's middle.
 */
export type OfferedFrom =
  | { is: 'launch'; name?: string }
  | { is: 'spot' }
  | { is: 'bay'; name: string }
  | { is: 'middle' };

/** What a list was in order of when it was first looked at. It never changes, as the order it's of doesn't. */
export interface OfferedOrder {
  near: NearPlace;
  from: OfferedFrom;
}

/** What has been shown of the list so far. */
export interface OfferedList {
  /** Every row there has been, in the order they came in: one off the map for now keeps its place. */
  shown: readonly string[];
  /** Where the list on screen was settled from. Absent while nobody is looking at one. */
  from?: { near: NearPlace | undefined };
  /** Absent where there was no distance to go by: nowhere to measure from, a track to follow, or just one row. */
  order?: OfferedOrder;
  /** They've asked for the rest of the lake's, so there is no handful any more. */
  all?: true;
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
  /** Where the report has them getting on, or the bay they found the lake by, or the lake's middle. */
  near: NearPlace | undefined;
  /** What `near` is, for the list to say what it's in order of. */
  from?: OfferedFrom;
  /**
   * Whether everything a list is settled from is in: what the lake has, what the report says already, where
   * their track went. Until then there are no rows, since what came in late would move them.
   */
  ready?: boolean;
}

/**
 * The rows to show now, and what to remember of them. While the section is open it goes by where the report
 * was when it was opened, so choosing a launch changes nothing on the screen; opened again, the ones by the
 * launch are there, after the rest.
 */
export function offeredHazards(
  before: OfferedList,
  { open, up, hazards, passed, answered, near, from: is, ready = true }: OfferedFacts,
): { rows: string[]; list: OfferedList; more: number } {
  if (!ready) return { rows: [], list: before, more: 0 };
  const from = (open && before.from) || { near };
  const wanted = passed.length > 0 ? passed : nearestHazards(hazards, from.near);
  // In the order the rest are in, which is what the line over them says.
  const rest = before.all === true ? byDistance(hazards, before.order?.near ?? from.near) : [];
  const rows = keepOrder(before.shown, [...wanted, ...answered, ...rest]).filter((id) =>
    up.includes(id),
  );
  const more = hazards.filter(({ id }) => up.includes(id) && !rows.includes(id)).length;
  const { order: _, from: __, ...kept } = before;
  if (!open || rows.length === 0)
    return {
      rows,
      more,
      list: before.order === undefined ? kept : { ...kept, order: before.order },
    };
  const first = before.shown.length === 0;
  const order =
    first && passed.length === 0 && rows.length > 1 && from.near !== undefined && is !== undefined
      ? { near: from.near, from: is }
      : before.order;
  return {
    rows,
    more,
    list: {
      ...kept,
      shown: keepOrder(before.shown, rows),
      from,
      ...(order !== undefined ? { order } : {}),
    },
  };
}

/** The rest of the lake's, too: they come in after the ones that are there. */
export const withTheRest = (list: OfferedList): OfferedList => ({ ...list, all: true });

/** The button that asks for them. */
export const theRestWords = (more: number): string =>
  more === 1 ? 'Show the other one' : `Show the other ${more}`;

/**
 * What the list is in order of, over it. It says what the first ones are, since that stays true whatever comes
 * in at the end. Of where they were when it was settled: a launch chosen since moved none of it, so it isn't
 * named, and one with no name of its own is said to be an earlier one.
 */
export function offeredOrderWords({ near, from }: OfferedOrder, now: LatLng | undefined): string {
  const still = now?.lat === near.lat && now.lng === near.lng;
  const which = {
    launch:
      from.is === 'launch' && from.name !== undefined
        ? from.name
        : still
          ? 'your launch'
          : 'the launch you had before',
    spot: still ? 'the spot you marked' : 'the spot you had before',
    bay: from.is === 'bay' ? from.name : '',
    middle: 'the middle of the lake',
  }[from.is];
  return `Starts with the ones nearest ${which}`;
}
