/**
 * **A report's hazards, as its page on the phone lists them** (D655): the ones it filed, the ones its
 * author marked on the lake that day apart from it, and the one line for everybody else's. The words and the
 * rules are core's; this puts them in order.
 */

import type { api } from '@skating/convex/api';
import {
  alsoMarkedLabel,
  crossingOffMapBadge,
  formatCardDay,
  hazardDetailLine,
  type MarkedBy,
  markedTooLine,
  otherHazardsLine,
  type ThinIceWarning,
  tellHazardsApart,
  type Units,
  unreadHazardsLine,
} from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

/** An instant is told in the reader's own zone, as the phone tells the rest of them. */
const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone;

type Filed = FunctionReturnType<typeof api.hazards.listForReport>;
export type AroundReport = FunctionReturnType<typeof api.hazards.aroundReport>;

export interface ReportHazardRow {
  id: string;
  label: string;
  detail: string;
  /** What its author wrote on it. */
  words?: string;
  /** "Noreen marked it too". */
  too?: string;
}

export interface ReportHazardsView {
  filed: ReportHazardRow[];
  /** Over `also`: "Also marked by Noreen", or "Marked by Noreen" with none filed above it. */
  alsoLabel: string;
  also: ReportHazardRow[];
  /** "4 more known hazards on Lake Morey". `null` with none, which is never said (D3). */
  others: string | null;
}

/**
 * Nothing until all of it is in, or a name or a count would change as it's read. What's around the report
 * may fail to be read: then it lists its own, and says there may be more.
 */
export function reportHazardsView(
  filed: Filed | undefined,
  read: AroundReport | Error | undefined,
  by: MarkedBy | null,
  { lakeName, units }: { lakeName: string | undefined; units: Units },
): ReportHazardsView | null {
  if (filed === undefined || read === undefined || by === null) return null;
  const failed = read instanceof Error;
  const around = failed ? { also: [], markedToo: [], onLake: [] } : read;
  const its = new Set(filed.map((hazard) => hazard.id));
  const also = around.also.filter((hazard) => !its.has(hazard.id));
  const listed = [...filed, ...also];
  const told = tellHazardsApart(listed, {}, units);
  const too = new Map(around.markedToo.map((who) => [who.hazardId, who]));
  const row = (hazard: Filed[number]): ReportHazardRow => {
    const one = told.get(hazard.id);
    const who = too.get(hazard.id);
    const marked = who === undefined ? null : markedTooLine(who);
    const offMap = hazard.retired
      ? 'Retired'
      : hazard.expired || hazard.ridgeGone
        ? crossingOffMapBadge(hazard)
        : undefined;
    return {
      id: hazard.id,
      label: one?.label ?? '',
      detail: hazardDetailLine(one, `Seen ${formatCardDay(hazard.firstReportedAt, HERE)}`, offMap),
      ...(hazard.words !== undefined ? { words: hazard.words } : {}),
      ...(marked !== null ? { too: marked } : {}),
    };
  };
  return {
    filed: filed.map(row),
    alsoLabel: alsoMarkedLabel(by, { first: filed.length === 0 }),
    also: also.map(row),
    // Thousands of ponds have no name, stored empty.
    others: failed
      ? unreadHazardsLine(listed.length, lakeName || undefined)
      : otherHazardsLine({
          onLake: read.onLake,
          listed: listed.map((hazard) => hazard.id),
          atLeast: read.onLakeCapped === true,
          lakeName: lakeName || undefined,
        }),
  };
}

/** Whose marks they are to this reader; `null` until it's known who may be named. */
export function markedByFor(
  author: { displayName: string; deleted?: boolean } | null | undefined,
  {
    own,
    blocked,
    staff,
    ready,
  }: {
    own: boolean;
    blocked: boolean;
    /** Reads content for a living: told whoever they've blocked, as the hazard's own page tells them (D37). */
    staff: boolean;
    /** The author, the reader and the reader's blocks have all been read. */
    ready: boolean;
  },
): MarkedBy | null {
  if (!ready) return null;
  if (own) return { own: true };
  return { name: !author || author.deleted || (blocked && !staff) ? null : author.displayName };
}

/** The report's warning: its own reading, else its author's mark, which has no figure. */
export function reportThinIce(
  reading: ThinIceWarning | null,
  around: Pick<AroundReport, 'thinIceMarked'> | undefined,
  by: MarkedBy | null,
): ThinIceWarning | null {
  return reading ?? (around?.thinIceMarked && by !== null ? { markedBy: by } : null);
}
