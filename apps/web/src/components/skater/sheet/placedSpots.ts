import {
  humanizeEnum,
  type ReportSheetState,
  SIGHTING_LABELS,
  selectedValues,
  sheetSightingKey,
  type Units,
  type Where,
} from '@skating/core';
import type { ConsoleMode } from './ConsoleMode';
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

/**
 * The ones to leave on the map while a question has it. Asked where something was, they need to see where they
 * have said something was already, or the second goes down on top of the first; the one they're answering is
 * drawn as the answer. Any other question is about something else, and the map is its own.
 */
export function spotsBeside(
  spots: readonly InstrumentSpot[],
  mode: ConsoleMode | null,
): readonly InstrumentSpot[] {
  if (mode === null) return spots;
  if (mode.kind !== 'where') return [];
  const its = mode.where?.point?.coord;
  return spots.filter(
    ({ point: { coord } }) => its === undefined || coord.lat !== its.lat || coord.lng !== its.lng,
  );
}
