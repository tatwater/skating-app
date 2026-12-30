import type { BBox } from '@skating/core';
import { useSkaterMapStore } from '@/stores/skaterMapStore';
import type { SheetBody } from './useSheetBody';

/**
 * The bay whose page is open behind the sheet, when it's one of this lake's: a map opened from a bay's
 * page opens on that bay, as a hazard's does.
 */
export function useBayBehind(body: SheetBody | null): BBox | undefined {
  const subAreaId = useSkaterMapStore(({ specs: { view } }) =>
    body !== null && view?.focus?.bodyId === body.waterBodyId ? view.focus.subAreaId : undefined,
  );
  return body?.bays.find((b) => b.id === subAreaId)?.bbox;
}
