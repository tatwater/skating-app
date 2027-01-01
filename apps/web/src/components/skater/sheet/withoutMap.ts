import type { HazardFlowMapState } from '../actions/useHazardMap';
import type { WithoutMap } from '../map/MapBoundary';
import type { ConsoleMode } from './ConsoleMode';

/**
 * What a sheet's map says can still be done when it couldn't start, or stopped (`MapBoundary`). Only a hazard needs
 * the map: every question a report asks on it has another way to answer, or can be left out. What was
 * put on the map before it stopped is still there, and is said to be: a photo's spot goes with it.
 */
const WITHOUT_MAP: Record<ConsoleMode['kind'], string> = {
  where: 'You can still pick a place from the list, say it in your words, or skip this one.',
  putIn: 'You can still pick your launch from the list if it’s there, or skip this one.',
  lot: 'You can still pick the lot from the list if it’s there, or skip this one.',
  place: 'Your photo still goes with the report, just without a spot on the map.',
  look: 'Anything your report asks about this one can still be answered.',
};

export function withoutMapWords(mode: ConsoleMode | null): string {
  if (mode === null) return 'You can still fill in your report and post it.';
  if (mode.kind === 'place' && mode.placed !== undefined)
    return 'Your photo keeps the spot it already has, unless you take it off the map.';
  return WITHOUT_MAP[mode.kind];
}

/** A hazard drawn before the map stopped (a draft come back to) posts as it is: *Post* is lit for it. */
export function hazardWithoutMap(
  mapState: HazardFlowMapState | null,
  inReport: boolean,
): WithoutMap {
  return mapState?.postable
    ? 'What you drew is still here, and you can still post it. Changing where it is takes the map.'
    : {
        never: `Hazards are drawn on the map, so this one can’t be posted from here. Try another browser or device, or describe it in ${inReport ? 'your' : 'a'} report.`,
        stopped:
          'Hazards are drawn on the map, so this one waits for it to come back. What you’ve put in so far is still here.',
      };
}

export const MOVE_WITHOUT_MAP: WithoutMap = {
  never:
    'Moving this takes the map, so for now it stays where it is. Another browser or device should do it.',
  stopped: 'Moving this takes the map, so for now it stays where it is.',
};

export const accidentWithoutMap = (placed: boolean): string =>
  placed
    ? 'The spot you picked stays where it is, and the rest of your report still posts.'
    : 'You can leave the spot out. The rest of your report still posts.';
