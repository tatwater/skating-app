import {
  crossedName,
  crossingOnto,
  type HazardShape,
  type HazardType,
  type LatLng,
  sameDrawing,
} from '@skating/core';

/**
 * Moving or redrawing a hazard that's already up, in words: what goes with it, why Save is asleep, and
 * what happened. Nothing here speaks of the ice: the hazard is as old as it was, somewhere else (D3).
 */

/** What the card's button and the sheet are called. */
export const RESHAPE_LABEL = 'Move or redraw it';

/** What can change here and what can't, under the kind. */
export const RESHAPE_KEEPS =
  'Only where it is and its shape can change. It keeps the day you saw it. If it’s the wrong kind, take it back and mark it again.';

/** For a drawing made of more than one piece, or with a hole in it. */
export const REDRAW_ONLY =
  'This one’s outline can’t be moved piece by piece. Draw it again, and the new drawing takes its place.';

export const NOTHING_CHANGED = 'Nothing has changed yet';

/** What becomes of the crossings its author marked on it: how many go along, and how many come off. */
export interface CrossingsAfter {
  along: number;
  off: number;
}

/** What saving this drawing would do to them, by the rule the server goes by. */
export function crossingsAfter(
  type: HazardType,
  crossings: readonly LatLng[],
  shape: HazardShape | null,
): CrossingsAfter {
  if (shape === null || crossedName(type) === null) return { along: 0, off: 0 };
  const along = crossings.filter((mark) => crossingOnto(mark, { type, shape }) !== null).length;
  return { along, off: crossings.length - along };
}

/** Said before it's saved, one line for those that go along and one for those that come off. */
export function crossingLines({ along, off }: CrossingsAfter): { along?: string; off?: string } {
  const all = along + off;
  return {
    ...(along === 0
      ? {}
      : {
          along:
            along === 1
              ? `${all === 1 ? 'The crossing' : 'One crossing'} you marked on it goes along, to the nearest place on it.`
              : `${off === 0 ? 'The' : `${along} of the`} crossings you marked on it go along, each to the nearest place on it.`,
        }),
    ...(off === 0
      ? {}
      : {
          off:
            off === 1
              ? `${all === 1 ? 'The crossing' : 'One crossing'} you marked on it is too far from it now, and comes off the map when you save.`
              : `${along === 0 ? 'The' : `${off} of the`} crossings you marked on it are too far from it now, and come off the map when you save.`,
        }),
  };
}

/** Said once it's saved, with whatever happened to the crossings. */
export function savedWords({ moved, removed }: { moved: number; removed: number }): string {
  const parts = ['Your hazard is where you put it.'];
  if (moved > 0) parts.push(`The ${moved === 1 ? 'crossing' : 'crossings'} on it went along.`);
  if (removed > 0)
    parts.push(`${removed === 1 ? 'One crossing' : `${removed} crossings`} came off the map.`);
  return parts.join(' ');
}

/** Is this the drawing they opened? */
export const isUnchanged = (opened: HazardShape | null, now: HazardShape | null): boolean =>
  opened !== null && now !== null && sameDrawing(opened, now);
