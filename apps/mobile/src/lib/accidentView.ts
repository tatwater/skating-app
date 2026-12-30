/**
 * **Someone went through the ice, as a reader sees it on the phone** (D503). Every word is core's; this
 * reads a report into them, and hands on how everyone is only where a moderator shows it: the server
 * takes it off everyone else's read, and the author's own page says no more than anyone's.
 */

import {
  type Accident,
  type AccidentRow,
  accidentForReaders,
  accidentLead,
  accidentStoryRows,
  accidentWhen,
  firstName,
  rescueAddedLine,
  type ThinIceContext,
} from '@skating/core';

/** A report as it carries the section; one from before there was one carries nothing. */
interface MaybeAccident {
  skateEndTime: number;
  accident?: Accident;
  thinIceContext?: ThinIceContext;
}

export interface AccidentStory {
  /** `Pat went through the ice.` and when, on one line. */
  lead: string;
  when: string;
  rows: AccidentRow[];
  /** `Rescue details added Jan 11`, once somebody has been named. */
  rescueLine?: string;
}

/** *What happened*, or `null` on a report with no accident, which says nothing about the ice (D3). */
export function accidentStory(
  report: MaybeAccident,
  args: {
    /** Absent while it loads, and when nobody's name stands by the report: an account since deleted. */
    authorName: string | undefined;
    timeZone: string;
    now: number;
  },
): AccidentStory | null {
  if (!report.accident) return null;
  const accident = accidentForReaders(report.accident);
  const when = accidentWhen(
    {
      ...(accident.at !== undefined ? { at: accident.at } : {}),
      skateEndTime: report.skateEndTime,
    },
    args.timeZone,
    args.now,
  );
  const lead = accidentLead(accident.who, firstName(args.authorName ?? '') || 'the author');
  return {
    lead: `${lead.charAt(0).toUpperCase()}${lead.slice(1)}`,
    when: `${when.charAt(0).toUpperCase()}${when.slice(1)}`,
    rows: accidentStoryRows(accident, report.thinIceContext?.gear),
    ...(accident.rescue !== undefined
      ? { rescueLine: rescueAddedLine(accident.rescue.updatedAt, args.timeZone, args.now) }
      : {}),
  };
}

/** The box as `accidents.setRescue` takes it: nothing in it clears what was there. */
export function rescueToSave(text: string): string | null {
  return text.trim() === '' ? null : text.trim();
}
