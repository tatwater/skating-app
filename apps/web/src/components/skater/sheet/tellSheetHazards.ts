import { type HazardTold, tellHazardsApart, type Units } from '@skating/core';
import type { SheetBody } from './useSheetBody';

/**
 * What tells each hazard on this lake from the others, wherever the sheet names one: *Did you see any of
 * these?*, *Is that the one you mean?* and the author's own. Among all of the lake's, so the sheet never
 * has two words for one, nor one for two.
 */
export const tellSheetHazards = (
  body: SheetBody | null,
  units: Units,
): ReadonlyMap<string, HazardTold> =>
  tellHazardsApart(body?.hazards ?? [], { landmarks: body?.landmarks, frame: body?.frame }, units);
