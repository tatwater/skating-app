import {
  humanizeEnum,
  type ReportSheetState,
  SIGHTING_LABELS,
  selectedValues,
  sheetSightingKey,
  type Units,
  type Where,
} from '@skating/core';
import type { InstrumentSpot } from './instrumentFeatures';
import { readingFigure } from './ThicknessPanel';

/**
 * Every spot the report has put on the lake, with what it said there: a thickness by its figure, ice, a
 * surface or a sighting by its name. The map keeps showing one after its question is done. Not one whose
 * hazard has been moved since (`moved`, by its key): the map has that hazard, where it is now.
 */
export function placedSpots(
  sheet: ReportSheetState,
  units: Units,
  moved: ReadonlySet<string | null> = new Set(),
): InstrumentSpot[] {
  const at = (id: string, said: string, where: Where | undefined): InstrumentSpot[] =>
    where?.point === undefined ? [] : [{ id, said, point: where.point }];
  return [
    ...selectedValues(sheet, 'iceTypes').flatMap((c, i) =>
      at(`ice:${i}`, humanizeEnum(c.type), c.where),
    ),
    ...selectedValues(sheet, 'surfaceTags').flatMap((c, i) =>
      at(`surface:${i}`, humanizeEnum(c.type), c.where),
    ),
    ...selectedValues(sheet, 'sightings').flatMap((c, i) =>
      moved.has(sheetSightingKey(c)) ? [] : at(`seen:${i}`, SIGHTING_LABELS[c.type], c.where),
    ),
    ...selectedValues(sheet, 'thickness').flatMap((r, i) =>
      at(`thickness:${i}`, readingFigure(r, units) ?? 'Thickness', r.where),
    ),
  ];
}
