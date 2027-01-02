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
  spareChips,
} from './reportSheet';
import { humanizeEnum, SIGHTING_LABELS } from './reportView';
import { SIGHTING_HAZARD_TYPE } from './sightingHazards';
import { readingLabel } from './thicknessFound';
import type { HazardType, Sighting } from './types';
import type { Units } from './units';
import { isCompassSector, isWholeLakeOpen, saysExtent, sectorLabel, type Where } from './where';
import {
  patchWhere,
  placeOnly,
  pressSpot,
  samePlaceSaid,
  type WhereLake,
  waterUnmarked,
} from './wherePick';
import { whereQuestion } from './whereQuestion';

export interface WhereCardModel {
  /** `field:key`, stable across renders. */
  id: string;
  /** Which of the sheet's chips it's about. */
  field: LocatedFieldKey;
  key: string;
  /** What was seen there: its cards share it, one for each place. */
  type: string;
  label: string;
  /** What the card asks (`whereQuestion`). */
  question: string;
  where: Where | undefined;
  /**
   * Is where it was still to say? Not once it's answered in words, which is as good as some places get, nor
   * with a whole bay or part said, which is on the map though the water in it is asked for (`waterMeant`). Nor
   * is it of a {@link spare} one.
   */
  unanswered: boolean;
  /**
   * Is it here only because *+ Another place* was pressed, or its place was taken off again with another of its
   * kind still said (D724)? It says nothing and isn't sent, so it isn't counted, and *Done* takes it off.
   */
  spare: boolean;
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
   * *Skip*: the card as it stands here, and as it stood when its question opened if that's the one kept. Nothing
   * pressed since is left behind: for open water that would be a hazard on the map nobody meant. One more place
   * that never got one isn't a place, so its card goes ({@link spare}).
   */
  putBack: () => void;
  /**
   * Add one more place of this card's type; returns the new card's id, for the caller to open. With a place the
   * last press took (`placeBefore`), that one is this card's again and the new one is the new card's. Absent once
   * the whole lake is said, which leaves no other.
   */
  onAnotherPlace?: (took?: Where) => string;
}

export function whereCardsFor(
  state: ReportSheetState,
  field: LocatedFieldKey,
  dispatch: (action: SheetAction) => void,
  words: { label: (type: string) => string },
  lake: Pick<WhereLake, 'landmarks'> | null = null,
): WhereCardModel[] {
  const seenOfType = new Map<string, number>();
  const chips = selectedChips(state, field);
  const spares = spareChips(state, field);
  const wholeLakeOpen = chips.some((c) => saysAllOpen(field, c));
  const offIce = !fromTheIce(state);
  return chips.map((chip) => {
    const type = (chip.value as { type: string }).type;
    const n = (seenOfType.get(type) ?? 0) + 1;
    seenOfType.set(type, n);
    // On the ice the whole lake is no answer, so it doesn't look like the one they've given.
    const where =
      offIce || !saysAllOpen(field, chip) ? (chip.value as { where?: Where }).where : undefined;
    const marksWater = marksWaterIn(field, type);
    const hazardType = marksWater ? SIGHTING_HAZARD_TYPE[type as Sighting] : undefined;
    return {
      id: `${field}:${chip.key}`,
      field,
      key: chip.key,
      type,
      label: n === 1 ? words.label(type) : `${words.label(type)} (${n})`,
      question: whereQuestion(field, type, n),
      where,
      unanswered: !spares.has(chip.key) && toAnswer(state, field, chip, lake),
      spare: spares.has(chip.key),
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
      putBack: () =>
        dispatch(
          spares.has(chip.key)
            ? { type: 'deselect', field, key: chip.key }
            : { type: 'putPlaceBack', field, was: chip },
        ),
      ...(wholeLakeOpen && type === 'open'
        ? {}
        : {
            onAnotherPlace: (took) => {
              const key = nextPlaceKey(state, field, type);
              if (took !== undefined)
                dispatch({ type: 'setWhere', field, key: chip.key, where: took });
              const both = took !== undefined && where !== undefined;
              const moved = both ? secondPlace(took, where) : undefined;
              dispatch({
                type: 'select',
                field,
                key,
                value: { type, ...(moved !== undefined ? { where: moved } : {}) },
              });
              return `${field}:${key}`;
            },
          }),
    };
  });
}

/** The place that took another's, as a second one. The words typed for the first were about the first. */
const secondPlace = (first: Where, now: Where): Where | undefined =>
  now.words !== undefined && now.words === first.words
    ? patchWhere(now, { words: undefined })
    : now;

/** What {@link samePlaceAs} reads of a card: a screen's own may say no more than its name and its place. */
type CardWithPlace = Pick<WhereCardModel, 'id' | 'label' | 'where'> &
  Partial<Pick<WhereCardModel, 'type' | 'unanswered' | 'marksWater'>> & {
    field?: LocatedFieldKey | 'thickness';
  };

/** What a card's place is called for the next one to have it too. A state or an adjective is quoted. */
const placeLike = ({ field, type, label }: CardWithPlace) =>
  `Same place as ${
    field === 'iceTypes' || field === 'thickness' || type === 'open' || type === 'skim'
      ? `the ${label.toLowerCase()}`
      : `“${label}”`
  }`;

/** The fields with a place to answer, in the order the sheet asks them. */
const PLACED_FIELDS = ['sightings', 'iceTypes', 'surfaceTags', 'thickness'] as const;

/**
 * The answers in the sheet's other questions, for {@link samePlaceAs}: the nearest one before this question
 * first, and then the last of those after it, as somebody going up and down the sheet left them.
 */
export function answersElsewhere(
  state: ReportSheetState,
  here: readonly (typeof PLACED_FIELDS)[number][],
  lake: Pick<WhereLake, 'landmarks'> | null,
  units: Units = 'us',
): CardWithPlace[] {
  const [first] = here;
  const at = first === undefined ? -1 : PLACED_FIELDS.indexOf(first);
  const of = (field: (typeof PLACED_FIELDS)[number]): CardWithPlace[] =>
    here.includes(field)
      ? []
      : field === 'thickness'
        ? selectedChips(state, field).map(({ key, value }) => ({
            id: `thickness:${key}`,
            field,
            label: readingLabel(value, units),
            where: value.where,
          }))
        : whereCardsFor(
            state,
            field,
            () => {},
            {
              label: (type) =>
                field === 'sightings' ? SIGHTING_LABELS[type as Sighting] : humanizeEnum(type),
            },
            lake,
          );
  const before = PLACED_FIELDS.slice(0, at).flatMap(of);
  const after = PLACED_FIELDS.slice(at + 1).flatMap(of);
  return [...before.reverse(), ...after.reverse()];
}

/**
 * The place the answer before this card has, for a card with none to take in one press; `null` with nothing to
 * take. With none before it here, one from the sheet's other questions (`elsewhere`, the first to offer first).
 * Only its place: how much of it is this one's to say. Never filled in by itself. For open water and skim ice a
 * landmark's name still has its water to mark (`waterMeant`), and a spot that's on land isn't offered.
 */
export function samePlaceAs(
  cards: readonly CardWithPlace[],
  id: string,
  lake: WhereLake | null,
  elsewhere: readonly CardWithPlace[] = [],
): { label: string; where: Where } | null {
  const at = cards.findIndex((c) => c.id === id);
  const card = cards[at];
  if (card === undefined || card.where !== undefined) return null;
  const mine = cards.filter(
    (c) => c === card || (c.type !== undefined && c.type === card.type && c.field === card.field),
  );
  for (const before of [...cards.slice(0, at).reverse(), ...elsewhere]) {
    const where = before.unanswered && !before.marksWater ? undefined : placeOnly(before.where);
    if (where === undefined || mine.includes(before)) continue;
    if (card.marksWater && offTheWater(where, lake)) continue;
    // Said of this one already, on another of its cards.
    if (mine.some((c) => samePlaceSaid(placeOnly(c.where), where))) continue;
    return { label: placeLike(before), where };
  }
  return null;
}

/** Is this a marked spot that open water couldn't be at: on an island, or a beach? */
const offTheWater = ({ point }: Where, lake: WhereLake | null): boolean =>
  point !== undefined &&
  point.byName !== true &&
  pressSpot(undefined, point.coord, lake, {
    marksWater: true,
    radiusMeters: point.radiusMeters,
  }) === null;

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

/**
 * The card *Done* goes on to, or `null` for it to close: the next one still to answer. An answered card's *Done*
 * comes round to one before it too. From one left unanswered it only goes on, so it never asks twice.
 */
export function nextToAnswer<
  C extends { id: string; where: Where | undefined; unanswered?: boolean },
>(cards: readonly C[], id: string): C | null {
  const left = (c: C) => c.unanswered ?? c.where === undefined;
  const at = cards.findIndex((c) => c.id === id);
  const here = cards[at];
  const before = here !== undefined && left(here) ? [] : cards.slice(0, Math.max(at, 0));
  return [...cards.slice(at + 1), ...before].find(left) ?? null;
}

/**
 * Where *Skip* goes (D766): on as *Done* does, from the card as its question found it, which is how *Skip* leaves
 * it. So it never goes round to one that's been answered, and pressing it over and over always ends. `opened` is
 * the cards as they were then: all of the lake sets the others aside (D695), so they're back where it's taken back, and gone
 * again where it's what's put back.
 */
export function nextAfterSkip<
  C extends { id: string; where: Where | undefined; unanswered?: boolean },
>(cards: readonly C[], id: string, opened: readonly C[]): C | null {
  const found = opened.find((c) => c.id === id);
  const now = cards.find((c) => c.id === id);
  if (found === undefined) return nextToAnswer(cards, id);
  return saysExtent(now?.where, 'whole') || saysExtent(found.where, 'whole')
    ? nextToAnswer(opened, id)
    : nextToAnswer(
        cards.map((c) => (c.id === id ? found : c)),
        id,
      );
}

/** The line that opens the cards: how many are still to answer, or what there is to change. */
export function whereLineWords(
  cards: readonly {
    where: Where | undefined;
    unanswered?: boolean;
    spare?: boolean;
    offersWholeLake?: boolean;
  }[],
  /** A line under these says the report doesn't say where one was, so this doesn't say they're all placed. */
  unsaid = false,
): string {
  const said = cards.filter((c) => c.spare !== true);
  const left = said.filter((c) => c.unanswered ?? c.where === undefined).length;
  if (left > 0) return `${left} of ${said.length} to answer`;
  const [only] = said;
  return said.length === 1 && only?.offersWholeLake && saysExtent(only.where, 'whole')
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
  const spares = spareChips(state, field);
  const chips = selectedChips(state, field).filter(
    (c) => (c.value as { type: string }).type === type && !spares.has(c.key),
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
