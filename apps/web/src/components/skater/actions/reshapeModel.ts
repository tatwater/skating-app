import {
  type CrossingMark,
  crossedName,
  crossingAfter,
  type HazardShape,
  type HazardType,
  sameDrawing,
} from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';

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

/** What becomes of the crossings its author marked on it: how many go along, and how many come off, by why. */
export interface CrossingsAfter {
  along: number;
  far: number;
  ashore: number;
}

export const NO_CROSSINGS: CrossingsAfter = { along: 0, far: 0, ashore: 0 };

/** What saving this drawing would do to them: the save's own rule (core's `crossingAfter`). */
export function crossingsAfter(
  type: HazardType,
  crossings: readonly CrossingMark[],
  shape: HazardShape | null,
  polygon: Polygon | MultiPolygon | null,
): CrossingsAfter {
  if (shape === null || crossedName(type) === null) return NO_CROSSINGS;
  const after = { ...NO_CROSSINGS };
  for (const mark of crossings) {
    const goes = crossingAfter(mark, { type, shape }, polygon);
    after[goes.how === 'off' ? goes.why : 'along']++;
  }
  return after;
}

/** Said before it's saved: a line for those that go along, and one for each way the rest come off. */
export function crossingLines({ along, far, ashore }: CrossingsAfter): {
  along?: string;
  far?: string;
  ashore?: string;
} {
  const all = along + far + ashore;
  const those = (n: number) =>
    n === 1
      ? `${all === 1 ? 'The crossing' : 'One crossing'} you marked on it`
      : `${n === all ? 'The' : `${n} of the`} crossings you marked on it`;
  return {
    ...(along === 0
      ? {}
      : {
          along: `${those(along)} ${along === 1 ? 'goes along, to' : 'go along, each to'} the nearest place on it.`,
        }),
    ...(far === 0
      ? {}
      : {
          far: `${those(far)} ${far === 1 ? 'is too far from it now, and comes' : 'are too far from it now, and come'} off the map when you save.`,
        }),
    ...(ashore === 0
      ? {}
      : {
          ashore: `${those(ashore)} would end up on land, and ${ashore === 1 ? 'comes' : 'come'} off the map when you save.`,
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
