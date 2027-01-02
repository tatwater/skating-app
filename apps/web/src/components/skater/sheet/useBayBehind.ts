import {
  type BBox,
  type LatLng,
  type NearPlace,
  nearestFirst,
  type OfferedOrder,
  type SheetReport,
} from '@skating/core';
import { useMemo } from 'react';
import { useSkaterMapStore } from '@/stores/skaterMapStore';
import { middleOf } from './instrumentFeatures';
import { type SheetBody, UNNAMED_LAUNCH, useSheetBody } from './useSheetBody';

/**
 * A report's lake, as the report has it: with the bay it was found by, and where it says they got on. `editing`
 * is a report that's up, whose own spot the lake's map marks by now.
 */
export function useReportLake(
  report: Pick<SheetReport, 'sheet' | 'bayId'> | undefined,
  editing: boolean,
): SheetBody | null {
  const { waterBodyId, scalars } = report?.sheet ?? {};
  const body = useSheetBody(waterBodyId, undefined, {
    putInId: scalars?.putInId,
    ...(editing && scalars?.putInId === undefined ? { own: scalars?.point } : {}),
  });
  const bayId = report?.bayId;
  return useMemo(
    () => (body === null || bayId === undefined ? body : { ...body, bayId }),
    [body, bayId],
  );
}

/**
 * The bay a sheet is about the lake from: the one they found the lake by in its search, else the one whose
 * page is open behind it, when it's one of this lake's. `named` is the bay of a sheet opened for one.
 */
function useBay(
  body: SheetBody | null,
  named?: string,
): (SheetBody['bays'][number] & { bbox: BBox }) | undefined {
  const behind = useSkaterMapStore(({ specs: { view } }) =>
    body !== null && view?.focus?.bodyId === body.waterBodyId ? view?.focus?.subAreaId : undefined,
  );
  const id = named ?? body?.bayId ?? behind;
  const bay = id === undefined ? undefined : body?.bays.find((b) => b.id === id);
  return bay?.bbox === undefined ? undefined : { ...bay, bbox: bay.bbox };
}

/**
 * Where a sheet's map opens: on that bay.
 *
 * **One rule for every map a sheet opens**, the report's own, a hazard's, a hazard being moved, and a
 * spot's: it shows the bay for as long as everything already on it is in the bay, and the whole
 * lake when anything isn't; and it moves only for something chosen that's out of sight (`framedBounds`, by
 * the `chosen` each of them hands its map).
 */
export const useBayBehind = (body: SheetBody | null, named?: string): BBox | undefined =>
  useBay(body, named)?.bbox;

/** And what its lists begin with: what's in that bay, then what's nearest it (core's `nearestFirst`). */
export function useNearBay(
  body: SheetBody | null,
): (NearPlace & { id: string; name: string }) | undefined {
  const bay = useBay(body);
  const { id, name, bbox, polygon } = bay ?? {};
  return useMemo(
    () =>
      id === undefined || name === undefined || bbox === undefined
        ? undefined
        : { id, name, ...middleOf({ bbox }), ...(polygon !== undefined ? { bay: polygon } : {}) },
    [id, name, bbox, polygon],
  );
}

/**
 * What a list on the sheet starts nearest to, and what to call it: where they've said they got on, else the
 * bay. `undefined` with neither.
 */
export function nearestTo(
  body: SheetBody | null,
  { putInId, point }: { putInId?: string | undefined; point?: LatLng | undefined },
  bay: ReturnType<typeof useNearBay>,
): OfferedOrder | undefined {
  const putIn = body?.putIns.find((p) => p.id === putInId);
  const near = point ?? putIn?.coord;
  if (near === undefined) return bay && { near: bay, from: { is: 'bay', name: bay.name } };
  // A launch that's chosen puts the spot where it is.
  return putIn !== undefined && near.lat === putIn.coord.lat && near.lng === putIn.coord.lng
    ? {
        near,
        from: { is: 'launch', ...(putIn.name !== UNNAMED_LAUNCH ? { name: putIn.name } : {}) },
      }
    : { near, from: { is: 'spot' } };
}

/**
 * The lake's own places in that order, for a question that lists them: the bay first, then the ones nearest
 * it. Its landmarks wait for the lake to be read, since the bay coming in after them would move them.
 */
export function usePlacesByBay(body: SheetBody | null): {
  bays: SheetBody['bays'];
  landmarks: SheetBody['landmarks'];
  near: ReturnType<typeof useNearBay>;
} {
  const near = useNearBay(body);
  return useMemo(() => {
    const { bays = [], landmarks = [] } = body ?? {};
    if (near === undefined)
      return { bays, landmarks: body?.bayId !== undefined && body.loading ? [] : landmarks, near };
    const the = bays.filter((b) => b.id === near.id);
    const rest = bays.filter((b) => b.id !== near.id);
    const at = (b: (typeof bays)[number]) =>
      b.bbox === undefined ? near : middleOf({ bbox: b.bbox });
    return { bays: [...the, ...nearestFirst(rest, near, at)], landmarks, near };
  }, [body, near]);
}
