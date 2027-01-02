import type { api } from '@skating/convex/api';
import {
  answeredAgainWords,
  chipKeys,
  crossingOffMapBadge,
  type HazardTold,
  hazardDetailLine,
  type LatLng,
  markedTooLine,
  movedLine,
  type PlaceNamesNear,
  placeWords,
  readingSpot,
  reportAnswerWords,
  seasonOf,
  sightingsOf,
  type ThicknessReading,
  tellHazardsApart,
  thinIceOf,
  type Units,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import type { AccidentStorySpot } from '../accident/AccidentStory';
import { agoInSentence, dayInSentence, hazardWhenBy } from './panelTime';

/** One of a report's hazards, as the server lists it. */
export type ReportHazard = FunctionReturnType<typeof api.hazards.listForReport>[number];

/** A hazard a report answered about, and what it said of it. */
export type AnsweredHazard = FunctionReturnType<typeof api.hazardAnswers.inReport>[number];

/** What a report's lake has besides the hazards it filed (D655), as the server answers it. */
export type AroundReport = FunctionReturnType<typeof api.hazards.aroundReport>;

/** Either, as far as a list of them needs. */
export type ListedHazard = Omit<AnsweredHazard, 'verdict' | 'againAt'>;

/** One of a report's hazards, in words: the same line on the report's page and in its sheet. */
export interface ReportHazardLine {
  id: string;
  /** "Pressure ridge". */
  label: string;
  /**
   * "In the Narrows, by Shaker Bridge · Seen yesterday, posted today · A line about 1,200 ft long". One the
   * report only answered about says whose sighting that was: "Seen Monday by Noreen".
   */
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
  /** Who else marked the same one: "Noreen marked it too". */
  too?: string;
  /** Its author marked it there that day, apart from this report (D655). */
  also?: true;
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

/** What a report may say of the ice besides the hazards it lists. */
type ToldOfIce = Parameters<typeof sightingsOf>[0] & {
  surfaceTags?: Parameters<typeof chipKeys>[0];
  accident?: unknown;
  iceThickness?: { readings: readonly (ThicknessReading & Parameters<typeof readingSpot>[0])[] };
};

/** All a report has to say of hazards, for what either of its maps says with none on it. */
export interface ReportTold {
  report: ToldOfIce;
  /** Every one under its *Hazards*, whatever has become of it since: retired, folded, or on another lake. */
  listed: readonly unknown[];
  /** Its author marked thin ice there that day. */
  thinIceMarked: boolean;
  /**
   * That someone went through the ice on the lake lately, as another report tells: the page's own line on it, over its
   * map. It isn't this report's to tell of, but with it none is never what's known.
   */
  accidentHere: string | null;
}

/**
 * Does a report tell of a hazard that the map can be without? One it lists may have gone, or be a past winter's;
 * open water on the whole lake never had a mark (D695), nor has skim ice in words, thin ice with no spot, or an
 * accident nobody placed. Over a lake with no hazard up, a report with any of these must not be followed by
 * *No known hazards*.
 */
export const tellsOfHazards = ({
  report,
  listed,
  thinIceMarked,
}: Omit<ReportTold, 'accidentHere'>): boolean =>
  listed.length > 0 ||
  thinIceMarked ||
  report.accident !== undefined ||
  sightingsOf(report).some(({ type }) => type === 'open' || type === 'skim') ||
  chipKeys(report.surfaceTags).includes('overflow') ||
  (report.iceThickness?.readings ?? []).some(
    (reading) => readingSpot(reading) === null && thinIceOf({ readings: [reading] }) !== null,
  );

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
 * Each hazard on a report's list: what it is, where, when this report's author saw it, or who did, and how it was drawn,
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
      detail: hazardDetailLine(one, hazardWhenBy(hazard, now, hazard.seenBy), offMap),
      called: one?.called ?? label,
      ...(words !== undefined ? { words } : {}),
      ...(moved !== null ? { moved } : {}),
    };
  });
}

/**
 * Everything a report says of hazards, for its page: the ones it put up, the ones already there that it
 * answered about, each with what it said, and the ones its author marked there that day apart from it. Each
 * once, under the first of those it is, and told apart among all of them.
 */
export function reportPageHazards(
  filed: readonly ReportHazard[],
  answered: readonly AnsweredHazard[],
  around: Pick<AroundReport, 'also' | 'markedToo'> | undefined,
  now: number,
  { own, ...words }: { own: boolean } & NonNullable<Parameters<typeof reportHazardLines>[2]>,
): ReportHazardLine[] {
  // One it filed can be the one it answered about by now, folded together: the pin it put up speaks for it.
  const its = new Set(filed.map((hazard) => hazard.id));
  const others = new Map(answered.filter((h) => !its.has(h.id)).map((h) => [h.id as string, h]));
  const also = (around?.also ?? []).filter((h) => !its.has(h.id) && !others.has(h.id));
  const apart = new Set<string>(also.map((hazard) => hazard.id));
  const too = new Map((around?.markedToo ?? []).map((who) => [who.hazardId as string, who]));
  const listed = [...filed, ...others.values(), ...also];
  return reportHazardLines(listed, now, { own, ...words }).map((line) => {
    const other = others.get(line.id);
    const who = too.get(line.id);
    const marked = who === undefined ? null : markedTooLine(who);
    return {
      ...line,
      ...(marked !== null ? { too: marked } : {}),
      ...(apart.has(line.id) ? { also: true as const } : {}),
      ...(other !== undefined
        ? {
            said:
              other.againAt === undefined
                ? reportAnswerWords(other.verdict, other.type, { own })
                : answeredAgainWords(dayInSentence(other.againAt, now), { own }),
          }
        : {}),
    };
  });
}
