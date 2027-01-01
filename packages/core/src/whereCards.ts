/**
 * The where question's cards for a located field, as data both sheets render (A10-6's carousel,
 * D193, D210): one card per selected chip — a type said of two places is two cards, *Open water*
 * and *Open water (2)* — each able to add one more place of its type. Built here once so the phone
 * and the console, and the ice and the sightings rows on each, cannot drift (the A10-9 review found
 * four hand copies of this).
 */

import {
  chipKeysOfType,
  type LocatedFieldKey,
  nextPlaceKey,
  type ReportSheetState,
  type SheetAction,
  selectedChips,
} from './reportSheet';
import { SIGHTING_HAZARD_TYPE } from './sightingHazards';
import type { HazardType, Sighting } from './types';
import { isCompassSector, sectorLabel, type Where } from './where';
import { type WhereLake, waterUnmarked } from './wherePick';

export interface WhereCardModel {
  /** `field:key`, stable across renders. */
  id: string;
  /** Which of the sheet's chips it's about. */
  field: LocatedFieldKey;
  key: string;
  label: string;
  /** The card's question when "Where is the {label}?" does not read (a sighting is a state). */
  question?: string;
  where: Where | undefined;
  /**
   * Is where it was still to say? Not once it's answered in words, which is as good as some places get, nor
   * with a whole bay or part said, which is on the map though the water in it is asked for (`waterMeant`).
   */
  unanswered: boolean;
  /** Open water or skim ice: what's marked is a hazard, so a landmark's name isn't the whole answer. */
  marksWater: boolean;
  /** What that hazard is. */
  hazardType?: HazardType;
  onChange: (where: Where | undefined) => void;
  /** Add one more place of this card's type; returns the new card's id, for the caller to open. */
  onAnotherPlace: () => string;
}

export function whereCardsFor(
  state: ReportSheetState,
  field: LocatedFieldKey,
  dispatch: (action: SheetAction) => void,
  words: { label: (type: string) => string; question?: (type: string) => string },
  lake: Pick<WhereLake, 'landmarks'> | null = null,
): WhereCardModel[] {
  const seenOfType = new Map<string, number>();
  return selectedChips(state, field).map((chip) => {
    const type = (chip.value as { type: string }).type;
    const n = (seenOfType.get(type) ?? 0) + 1;
    seenOfType.set(type, n);
    const question = words.question?.(type);
    const { where } = chip.value as { where?: Where };
    const marksWater = marksWaterIn(field, type);
    const hazardType = marksWater ? SIGHTING_HAZARD_TYPE[type as Sighting] : undefined;
    return {
      id: `${field}:${chip.key}`,
      field,
      key: chip.key,
      label: n === 1 ? words.label(type) : `${words.label(type)} (${n})`,
      ...(question !== undefined ? { question } : {}),
      where,
      unanswered: toAnswer(chip, marksWater, lake),
      marksWater,
      ...(hazardType !== undefined ? { hazardType } : {}),
      onChange: (where) =>
        dispatch({
          type: 'setWhere',
          field,
          key: chip.key,
          ...(where !== undefined ? { where } : {}),
        }),
      onAnotherPlace: () => {
        const key = nextPlaceKey(state, field, type);
        dispatch({ type: 'select', field, key, value: { type } });
        return `${field}:${key}`;
      },
    };
  });
}

const marksWaterIn = (field: LocatedFieldKey, type: string): boolean =>
  field === 'sightings' && SIGHTING_HAZARD_TYPE[type as Sighting] !== undefined;

function toAnswer(
  chip: { value: unknown; askWhere?: true },
  marksWater: boolean,
  lake: Pick<WhereLake, 'landmarks'> | null,
): boolean {
  const { where } = chip.value as { where?: Where };
  return (
    where === undefined || chip.askWhere === true || (marksWater && waterUnmarked(where, lake))
  );
}

/** Deselect a type in a located field — every place it was said of. */
export function deselectEveryPlace(
  state: ReportSheetState,
  field: LocatedFieldKey,
  type: string,
  dispatch: (action: SheetAction) => void,
): void {
  for (const key of chipKeysOfType(state, field, type)) dispatch({ type: 'deselect', field, key });
}

/**
 * What a chip's mark says: the first place's part of the water (or ◆ / ◇), and how many more places it
 * has. A compass part as the ring letters it, "NE"; any other in words, "near shore". ◇ is one still to
 * answer, as its card's dot says it.
 */
export function whereMarkText(
  state: ReportSheetState,
  field: LocatedFieldKey,
  type: string,
  lake: Pick<WhereLake, 'landmarks'> | null = null,
): string {
  const chips = selectedChips(state, field).filter(
    (c) => (c.value as { type: string }).type === type,
  );
  const [chip] = chips;
  const answered = chip !== undefined && !toAnswer(chip, marksWaterIn(field, type), lake);
  const first = (chip?.value as { where?: Where } | undefined)?.where;
  const sector = first?.sector;
  const part =
    sector === undefined || isCompassSector(sector) ? sector : sectorLabel(sector).toLowerCase();
  const base = part ? `◆ ${part}` : answered ? '◆' : '◇';
  return chips.length > 1 ? `${base} +${chips.length - 1}` : base;
}
