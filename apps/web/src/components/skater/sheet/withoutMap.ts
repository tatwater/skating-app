import type { ConsoleMode } from './ConsoleMode';

/**
 * What a sheet's map says can still be done when it couldn't start (`MapBoundary`). Only a hazard needs
 * the map: every question a report asks on it has another way to answer, or can be left out.
 */
const WITHOUT_MAP: Record<ConsoleMode['kind'], string> = {
  where: 'You can still pick a part of the lake, or skip this one.',
  putIn: 'You can still pick your launch from the list if it’s there, or skip this one.',
  lot: 'You can still pick the lot from the list if it’s there, or skip this one.',
  place: 'Your photo still goes with the report, just without a spot on the map.',
  look: 'You can still answer about this one in your report.',
};

export const withoutMapWords = (mode: ConsoleMode | null): string =>
  mode === null ? 'You can still fill in your report and post it.' : WITHOUT_MAP[mode.kind];

export const HAZARD_WITHOUT_MAP =
  'Hazards are drawn on the map, so this one can’t be posted from here. Try another browser or device, or describe it in a report.';

export const MOVE_WITHOUT_MAP =
  'Moving this takes the map, so for now it stays where it is. Another browser or device should do it.';

export const ACCIDENT_WITHOUT_MAP =
  'You can leave the spot out. The rest of your report still posts.';
