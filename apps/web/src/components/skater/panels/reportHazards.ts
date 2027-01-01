import type { api } from '@skating/convex/api';
import {
  answeredAgainWords,
  crossingOffMapBadge,
  type HazardTold,
  hazardDetailLine,
  type LatLng,
  movedLine,
  type PlaceNamesNear,
  placeWords,
  reportAnswerWords,
  seasonOf,
  tellHazardsApart,
  type Units,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import type { AccidentStorySpot } from '../accident/AccidentStory';
import { agoInSentence, dayInSentence, hazardWhen } from './panelTime';

/** One of a report's hazards, as the server lists it. */
export type ReportHazard = FunctionReturnType<typeof api.hazards.listForReport>[number];

/** A hazard a report answered about, and what it said of it. */
export type AnsweredHazard = FunctionReturnType<typeof api.hazardAnswers.inReport>[number];

/** Either, as far as a list of them needs. */
export type ListedHazard = Omit<AnsweredHazard, 'verdict' | 'againAt'>;

/** One of a report's hazards, in words: the same line on the report's page and in its sheet. */
export interface ReportHazardLine {
  id: string;
  /** "Pressure ridge". */
  label: string;
  /** "In the Narrows, by Shaker Bridge · Seen yesterday, posted today · A line about 1,200 ft long". */
  detail: string;
  /** The kind and the place, for a button or a question about this one of them. */
  called: string;
  /**
   * What the report said of one that was already on the map: "They said it was still there". Of one its
   * author has answered about again since, that, and never what it said.
   */
  said?: string;
  /** What the report's author wrote on it. */
  words?: string;
  /** "Moved by the person who reported it, 2 hours ago", as its own page says: where it is now is `detail`'s. */
  moved?: string;
}

/** Where someone went through, of a report's hazards (D542). */
export interface ReportSpot {
  /** What *What happened* says of it. */
  story: AccidentStorySpot;
  coord: LatLng;
  /** The lake's map draws it now, so it can be the one picked out there. One that has gone can't: with
   *  nothing to pick out, every other hazard would step back for it. */
  drawn: boolean;
}

/** The lake's map draws it now. */
export const onTheMap = (hazard: ListedHazard, now: number): boolean =>
  !hazard.retired &&
  !hazard.expired &&
  hazard.ridgeGone === undefined &&
  seasonOf(hazard.firstReportedAt) === seasonOf(now);

/** The spot a report gave for the accident, or `null`: which says nothing of where it was. */
export function accidentSpotOf(
  hazards: readonly ReportHazard[] | undefined,
  now: number,
  units?: Units,
): ReportSpot | null {
  const spot = hazards?.find((h) => h.wentThrough !== undefined);
  if (spot?.wentThrough === undefined) return null;
  const place = placeWords(spot.wentThrough, units);
  return {
    story: { hazardId: spot.id, ...(place !== undefined ? { place } : {}) },
    coord: spot.wentThrough.coord,
    drawn: onTheMap(spot, now),
  };
}

/**
 * Each hazard on a report's list: what it is, where, when this report's author saw it, and how it was drawn,
 * in words that are its own among them. One that's off the map says so in the words its own page has, which
 * are about the marker and never the ice (D3).
 */
export function reportHazardLines(
  hazards: readonly ListedHazard[],
  now: number,
  {
    place,
    units,
    lake,
    own = false,
  }: {
    /** The report is the reader's. */
    own?: boolean;
    place?: PlaceNamesNear | undefined;
    units?: Units;
    /** What each is called among all of the lake's, where they're listed beside others of them. */
    lake?: ReadonlyMap<string, HazardTold>;
  } = {},
): ReportHazardLine[] {
  const told = tellHazardsApart(hazards, place, units);
  return hazards.map((hazard) => {
    const one = lake?.get(hazard.id) ?? told.get(hazard.id);
    const label = one?.label ?? '';
    const { mayTakeBack, wentThrough, words } = hazard as Partial<ReportHazard>;
    const accident = wentThrough !== undefined;
    // Theirs, by the way to take it back: which a spot where someone went through never has.
    const moved = movedLine(
      hazard,
      { own: mayTakeBack === true || (own && accident), accident },
      (ms) => agoInSentence(ms, now),
    );
    const offMap = hazard.retired
      ? 'Retired'
      : hazard.expired || hazard.ridgeGone
        ? crossingOffMapBadge(hazard)
        : undefined;
    return {
      id: hazard.id,
      label,
      detail: hazardDetailLine(one, hazardWhen(hazard, now), offMap),
      called: one?.called ?? label,
      ...(words !== undefined ? { words } : {}),
      ...(moved !== null ? { moved } : {}),
    };
  });
}

/**
 * Everything a report says of hazards, for its page: the ones it put up, then the ones already there that it
 * answered about, each with what it said. Told apart among all of them.
 */
export function reportPageHazards(
  filed: readonly ReportHazard[],
  answered: readonly AnsweredHazard[],
  now: number,
  { own, ...words }: { own: boolean } & NonNullable<Parameters<typeof reportHazardLines>[2]>,
): ReportHazardLine[] {
  // One it filed can be the one it answered about by now, folded together: the pin it put up speaks for it.
  const its = new Set(filed.map((hazard) => hazard.id));
  const others = new Map(answered.filter((h) => !its.has(h.id)).map((h) => [h.id as string, h]));
  return reportHazardLines([...filed, ...others.values()], now, { own, ...words }).map((line) => {
    const other = others.get(line.id);
    return other === undefined
      ? line
      : {
          ...line,
          said:
            other.againAt === undefined
              ? reportAnswerWords(other.verdict, other.type, { own })
              : answeredAgainWords(dayInSentence(other.againAt, now), { own }),
        };
  });
}
