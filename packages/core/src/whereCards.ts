/**
 * The where question's cards for a located field, as data both sheets render (A10-6's carousel,
 * D193, D210): one card per selected chip — a type said of two places is two cards, *Open water*
 * and *Open water (2)* — each able to add one more place of its type. Built here once so the phone
 * and the console, and the ice and the sightings rows on each, cannot drift (the A10-9 review found
 * four hand copies of this).
 */

import { sightingAllowedFrom } from './report';
import {
  chipKeysOfType,
  type LocatedFieldKey,
  nextPlaceKey,
  type ReportSheetState,
  type SheetAction,
  selectedChips,
  selectedValues,
} from './reportSheet';
import { SIGHTING_HAZARD_TYPE } from './sightingHazards';
import type { HazardType, Sighting } from './types';
import { isCompassSector, isWholeLakeOpen, saysExtent, sectorLabel, type Where } from './where';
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
  /**
   * Is *The whole lake* one of the answers (D695)? Of open water, seen from off the ice: somebody on it says
   * which part they saw (D210).
   */
  offersWholeLake: boolean;
  onChange: (where: Where | undefined) => void;
  /**
   * Add one more place of this card's type; returns the new card's id, for the caller to open. Absent once the
   * whole lake is said, which leaves no other.
   */
  onAnotherPlace?: () => string;
}

export function whereCardsFor(
  state: ReportSheetState,
  field: LocatedFieldKey,
  dispatch: (action: SheetAction) => void,
  words: { label: (type: string) => string; question?: (type: string) => string },
  lake: Pick<WhereLake, 'landmarks'> | null = null,
): WhereCardModel[] {
  const seenOfType = new Map<string, number>();
  const chips = selectedChips(state, field);
  const wholeLakeOpen = chips.some((c) => saysAllOpen(field, c));
  const offIce = !fromTheIce(state);
  return chips.map((chip) => {
    const type = (chip.value as { type: string }).type;
    const n = (seenOfType.get(type) ?? 0) + 1;
    seenOfType.set(type, n);
    const question = words.question?.(type);
    // On the ice the whole lake is no answer, so it doesn't look like the one they've given.
    const where =
      offIce || !saysAllOpen(field, chip) ? (chip.value as { where?: Where }).where : undefined;
    const marksWater = marksWaterIn(field, type);
    const hazardType = marksWater ? SIGHTING_HAZARD_TYPE[type as Sighting] : undefined;
    return {
      id: `${field}:${chip.key}`,
      field,
      key: chip.key,
      label: n === 1 ? words.label(type) : `${words.label(type)} (${n})`,
      ...(question !== undefined ? { question } : {}),
      where,
      unanswered: toAnswer(state, field, chip, lake),
      marksWater,
      offersWholeLake: field === 'sightings' && type === 'open' && offIce,
      ...(hazardType !== undefined ? { hazardType } : {}),
      onChange: (where) =>
        dispatch({
          type: 'setWhere',
          field,
          key: chip.key,
          ...(where !== undefined ? { where } : {}),
        }),
      ...(wholeLakeOpen && type === 'open'
        ? {}
        : {
            onAnotherPlace: () => {
              const key = nextPlaceKey(state, field, type);
              dispatch({ type: 'select', field, key, value: { type } });
              return `${field}:${key}`;
            },
          }),
    };
  });
}

const marksWaterIn = (field: LocatedFieldKey, type: string): boolean =>
  field === 'sightings' && SIGHTING_HAZARD_TYPE[type as Sighting] !== undefined;

const saysAllOpen = (field: LocatedFieldKey, chip: { value: unknown }): boolean =>
  field === 'sightings' && isWholeLakeOpen(chip.value as { type: string; where?: Where });

const fromTheIce = (state: ReportSheetState): boolean =>
  selectedValues(state, 'observedFrom')[0] === 'on_ice';

function toAnswer(
  state: ReportSheetState,
  field: LocatedFieldKey,
  chip: { value: unknown; askWhere?: true },
  lake: Pick<WhereLake, 'landmarks'> | null,
): boolean {
  const { type, where } = chip.value as { type: string; where?: Where };
  return (
    where === undefined ||
    chip.askWhere === true ||
    (marksWaterIn(field, type) && waterUnmarked(where, lake)) ||
    // *Post* won't take all of the lake from somebody on the ice, so the part is still to say.
    (field === 'sightings' && fromTheIce(state) && !sightingAllowedFrom('on_ice', where))
  );
}

/** The line that opens the cards: how many are still to answer, or what there is to change. */
export function whereLineWords(
  cards: readonly {
    where: Where | undefined;
    unanswered?: boolean;
    offersWholeLake?: boolean;
  }[],
  /** A line under these says the report doesn't say where one was, so this doesn't say they're all placed. */
  unsaid = false,
): string {
  const left = cards.filter((c) => c.unanswered ?? c.where === undefined).length;
  if (left > 0) return `${left} of ${cards.length} to answer`;
  const [only] = cards;
  return cards.length === 1 && only?.offersWholeLake && saysExtent(only.where, 'whole')
    ? 'The whole lake. Change it'
    : unsaid
      ? 'Change one'
      : 'All placed. Change one';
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
  const answered = chip !== undefined && !toAnswer(state, field, chip, lake);
  const first = (chip?.value as { where?: Where } | undefined)?.where;
  const sector = first?.sector;
  const part =
    answered && chips.some((c) => saysAllOpen(field, c))
      ? 'whole lake'
      : sector === undefined || isCompassSector(sector)
        ? sector
        : sectorLabel(sector).toLowerCase();
  const base = part ? `◆ ${part}` : answered ? '◆' : '◇';
  return chips.length > 1 ? `${base} +${chips.length - 1}` : base;
}
