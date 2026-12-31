import type { BBox } from '@skating/core';
import { useSkaterMapStore } from '@/stores/skaterMapStore';
import type { SheetBody } from './useSheetBody';

/**
 * The bay a sheet's map opens on: the one whose page is open behind the sheet, when it's one of this lake's.
 *
 * **One rule for every map a sheet opens over a bay's page**, the report's own, a hazard's, a hazard being
 * moved, and a spot's: it shows the bay for as long as everything already on it is in the bay, and the whole
 * lake when anything isn't; and it moves only for something chosen that's out of sight (`framedBounds`, by
 * the `chosen` each of them hands its map).
 */
export function useBayBehind(body: SheetBody | null, named?: string): BBox | undefined {
  const behind = useSkaterMapStore(({ specs: { view } }) =>
    body !== null && view?.focus?.bodyId === body.waterBodyId ? view?.focus?.subAreaId : undefined,
  );
  const subAreaId = named ?? behind;
  if (subAreaId === undefined) return undefined;
  return body?.bays.find((b) => b.id === subAreaId)?.bbox;
}
