import {
  type Accident,
  accidentForReaders,
  accidentLead,
  accidentStoryRows,
  accidentWhen,
  firstName,
  rescueAddedLine,
  type ThinIceGear,
} from '@skating/core';

import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import type { AccidentStoryData, AccidentStorySpot } from './AccidentStory';

/**
 * The section in words, on the lake's own clock. How everyone is comes off here as well as at the server,
 * unless a moderator shows it, so a report opened by its author or by staff reads the same as anyone's.
 */
export function accidentStory(
  accident: Accident,
  report: {
    skateEndTime: number;
    /** `null` when nobody's name stands by the report: an account since deleted. */
    authorName: string | null;
    timeZone: string;
    now: number;
    /** What they had with them (`thinIceContext`), as far as they said. */
    gear?: readonly ThinIceGear[] | undefined;
    /** The spot they put on the map, once it's known. */
    spot?: AccidentStorySpot | null;
  },
): AccidentStoryData {
  const shown = accidentForReaders(accident);
  const name =
    report.authorName === null
      ? ACCIDENT_WEB_WORDS.unnamedAuthor
      : firstName(report.authorName) || report.authorName;
  const lead = accidentLead(shown.who, name);
  return {
    lead: lead.charAt(0).toUpperCase() + lead.slice(1),
    when: accidentWhen(
      {
        ...(shown.at !== undefined ? { at: shown.at } : {}),
        skateEndTime: report.skateEndTime,
      },
      report.timeZone,
      report.now,
    ),
    spot: report.spot ?? null,
    rows: accidentStoryRows(shown, report.gear),
    rescueLine:
      shown.rescue !== undefined
        ? rescueAddedLine(shown.rescue.updatedAt, report.timeZone, report.now)
        : null,
    rescue: shown.rescue?.text ?? null,
  };
}
