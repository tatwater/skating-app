/**
 * **Where it was, marked on the real map.** The sheet's own little lake has no zoom, which will do for a pond;
 * on a long lake, or for the water off a landmark, the sheet asks the map for it here. What was said already
 * stays on the sheet the whole time: nothing is changed until *Done* hands the spot back.
 */

import {
  type BBox,
  type HazardDraft,
  type HazardType,
  haversineMeters,
  landmarkLetGo,
  landmarkLetGoWords,
  placeBox,
  pressSpot,
  stepSize,
  WHERE_SPOT_RADIUS_M,
  WHERE_SPOT_STEPS_M,
  type Where,
  type WhereLake,
} from '@skating/core';
import { handOff } from './handOff';

export interface WhereAsk {
  /** The Report it's for: with that gone, nobody wants the answer. */
  reportId: string;
  waterBodyId?: string;
  question: string;
  where: Where | undefined;
  /** What the water marked goes on the map as. Absent, it's only where something was, and has no size. */
  type?: HazardType;
  lake: WhereLake | null;
  keep: (where: Where) => void;
}

const asks = handOff<WhereAsk>();
export const askForWater = asks.leave;
export const takeWhereAsk = asks.take;
export const useWhereAsk = asks.usePending;

/** What the map opens with: the spot already marked, or none, where a landmark was only named. */
export function draftForWhere({ where }: WhereAsk): HazardDraft {
  const spot = where?.point?.byName === true ? undefined : where?.point;
  return {
    geometryKind: 'point_radius',
    coord: spot?.coord ?? null,
    radiusMeters: spot?.radiusMeters ?? WHERE_SPOT_RADIUS_M,
  };
}

/** The answer as it's drawn; `null` with nothing marked, or a mark that's off the lake. */
export function whereFromDraft(ask: WhereAsk, draft: HazardDraft | null): Where | null {
  if (draft?.geometryKind !== 'point_radius' || draft.coord === null) return null;
  return pressSpot(ask.where, draft.coord, ask.lake, {
    marksWater: ask.type !== undefined,
    radiusMeters: draft.radiusMeters,
  });
}

/** Is the spot drawn, and nowhere on the lake? */
export const offTheLake = (ask: WhereAsk, draft: HazardDraft | null): boolean =>
  draft?.geometryKind === 'point_radius' &&
  draft.coord !== null &&
  whereFromDraft(ask, draft) === null;

/** A tap that's nearer than this to where it's brought isn't moved: a float's width would move it forever. */
const SETTLED_M = 1;

/** The spot where it will be filed: one that just missed the lake is on its shore, and its circle with it. */
export function onTheLake(ask: WhereAsk, draft: HazardDraft): HazardDraft {
  const at = whereFromDraft(ask, draft)?.point?.coord;
  if (at === undefined || draft.geometryKind !== 'point_radius' || draft.coord === null)
    return draft;
  return haversineMeters(at, draft.coord) < SETTLED_M ? draft : { ...draft, coord: at };
}

/** One size up or down, as far as a spot goes: farther than a hazard drawn by hand, which has other shapes. */
export const resizeMark = (draft: HazardDraft, direction: 1 | -1): HazardDraft =>
  draft.geometryKind === 'point_radius'
    ? { ...draft, radiusMeters: stepSize(draft.radiusMeters, WHERE_SPOT_STEPS_M, direction) }
    : draft;

/** What's asked of the map, and what's said of the landmark a spot is too far from to be called by. */
export function whereAskWords(ask: WhereAsk, draft: HazardDraft | null): string {
  const marked = whereFromDraft(ask, draft);
  const letGo = marked && landmarkLetGo(ask.where, marked);
  if (letGo) return landmarkLetGoWords(letGo);
  const named = ask.where?.point?.byName === true ? ask.where.point.name : undefined;
  if (marked !== null) return 'Tap again to move it.';
  return named === undefined ? 'Tap the spot on the lake.' : `Tap the water you mean by ${named}.`;
}

/** Where the map goes for it: the landmark, the bay or the spot, else `null` for the whole lake. */
export function focusForWhere({ lake, where }: WhereAsk): {
  lat: number;
  lng: number;
  bounds: BBox;
} | null {
  const bounds = placeBox(lake, where);
  return (
    bounds && {
      lat: (bounds.minLat + bounds.maxLat) / 2,
      lng: (bounds.minLng + bounds.maxLng) / 2,
      bounds,
    }
  );
}
