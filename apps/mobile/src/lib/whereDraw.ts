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
  type LetGo,
  landmarkLetGo,
  landmarkLetGoWords,
  placeBox,
  pressSpot,
  stepSize,
  WHERE_SPOT_RADIUS_M,
  WHERE_SPOT_STEPS_M,
  type Where,
  type WhereLake,
  type WherePoint,
  waterMeant,
} from '@skating/core';
import { handOff } from './handOff';

export interface WhereAsk {
  /** The Report it's for: with that gone, nobody wants the answer. */
  reportId: string;
  waterBodyId?: string;
  question: string;
  /** The answer as the map opened on it. */
  where: Where | undefined;
  /** The answer on the sheet by now: with the map still up, they can have gone back and said more. */
  now: () => Where | undefined;
  /** The landmark its spot was marked too far from before this. */
  letGo?: LetGo | null;
  /** What the water marked goes on the map as. Absent, it's only where something was, and has no size. */
  type?: HazardType;
  lake: WhereLake | null;
  keep: (where: Where) => void;
}

const asks = handOff<WhereAsk>();
export const askForWater = asks.leave;
export const takeWhereAsk = asks.take;
export const useWhereAsk = asks.usePending;

/** What the map opens with: the spot already marked, or none, where a landmark was only named or it's off the lake. */
export function draftForWhere(ask: WhereAsk): HazardDraft {
  const { where } = ask;
  const spot = where?.point?.byName === true ? undefined : where?.point;
  const draft: HazardDraft = {
    geometryKind: 'point_radius',
    coord: spot?.coord ?? null,
    radiusMeters: spot?.radiusMeters ?? WHERE_SPOT_RADIUS_M,
  };
  return offTheLake(ask, draft) ? { ...draft, coord: null } : draft;
}

/** The answer as it's drawn; `null` with nothing marked, or a mark that's off the lake. */
export function whereFromDraft(ask: WhereAsk, draft: HazardDraft | null): Where | null {
  if (draft?.geometryKind !== 'point_radius' || draft.coord === null) return null;
  return pressSpot(ask.where, draft.coord, ask.lake, {
    marksWater: ask.type !== undefined,
    radiusMeters: draft.radiusMeters,
    letGo: ask.letGo,
  });
}

/** The same, put on what the sheet says by now: only the spot is the map's to change. */
export function whereToKeep(ask: WhereAsk, draft: HazardDraft | null): Where | null {
  const chosen = ask.where?.point;
  const letGo = chosen?.landmarkId === undefined ? ask.letGo : letGoOf(chosen);
  return whereFromDraft({ ...ask, where: ask.now(), letGo }, draft);
}

const letGoOf = (from: WherePoint): LetGo => ({ name: from.name ?? '', from });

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
  const letGo = marked && landmarkLetGo(ask.where, marked, ask.letGo);
  if (letGo) return landmarkLetGoWords(letGo.name);
  if (marked !== null) return 'Tap again to move it.';
  const meant = ask.type === undefined ? null : waterMeant(ask.where, ask.lake);
  if (meant !== null) return `Tap ${meant}.`;
  const named = ask.where?.point?.byName === true ? ask.where.point.name : undefined;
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
