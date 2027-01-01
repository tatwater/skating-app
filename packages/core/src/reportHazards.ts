/**
 * **What a report says of the hazards on its lake** (D655): which marks count as its author's of that day,
 * and the words for them and for everybody else's. Read by the web, the phone and the server, so a card and
 * the open report can't tell it two ways.
 *
 * ⚠ **None is never said (D3).** A report with no hazards of its own, on a lake with none marked, says
 * nothing at all about either: only what is there gets a line.
 */

import { type ThinIce, thinIceLead, thinIceMark } from './thinIce';
import type { Units } from './units';
import { zonedParts } from './zonedTime';

/** The calendar day an instant falls on, on one clock: `2026-12-29`, which sorts as the days do. */
function dayOn(ms: number, timeZone: string): string {
  const { year, month, day } = zonedParts(ms, timeZone);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Was this seen the day of the skate, on the lake's own clock? A skate past midnight has both its days. The
 * reader's clock has no say: somebody reading from another zone would otherwise be told of other hazards.
 */
export function seenThatDay(
  seenAt: number,
  report: { skateEndTime: number; skateStartTime?: number },
  timeZone: string,
): boolean {
  const { skateEndTime: end, skateStartTime: start = end } = report;
  const day = dayOn(seenAt, timeZone);
  return day >= dayOn(Math.min(start, end), timeZone) && day <= dayOn(end, timeZone);
}

/**
 * Who a hazard is said to be by, over the ones a report's author marked apart from it. `null` is nobody
 * named: their account is gone, or there's a block between them and the reader, and a hazard's own page
 * doesn't name them either (D32). The hazard is listed all the same (D3).
 */
export type MarkedBy = { own: true } | { name: string | null };

const byWhom = (by: MarkedBy, unnamed: string): string =>
  'own' in by ? 'by you' : by.name === null ? unnamed : `by ${by.name}`;

/** `Pat`, `Pat and Noreen`, `Pat, Noreen and 2 others`: everyone's own name, and how many have none to give. */
function people(named: readonly string[], unnamed: number): string {
  const rest =
    unnamed === 1 ? 'someone else' : `${unnamed} ${named.length === 0 ? 'other people' : 'others'}`;
  const all = unnamed === 0 ? [...named] : [...named, rest];
  const last = all.pop() ?? '';
  return all.length === 0 ? last : `${all.join(', ')} and ${last}`;
}

/**
 * Under a hazard more than one person marked: `Noreen marked it too`. The report's author is never among
 * them, and one whose account is gone, or who has a block with the reader, counts without a name.
 */
export function markedTooLine(who: {
  you?: boolean | undefined;
  names: readonly string[];
  others: number;
}): string | null {
  const named = [...(who.you ? ['you'] : []), ...who.names];
  if (named.length + who.others === 0) return null;
  const line = people(named, who.others);
  return `${line.charAt(0).toUpperCase()}${line.slice(1)} marked it too`;
}

/** Over the hazards the author marked on this lake that day, and not in the report. */
export const alsoMarkedLabel = (by: MarkedBy): string => `Also marked ${byWhom(by, 'that day')}`;

/**
 * What brings the thin-ice warning to a report (D655): its readings, or the author's own mark on the map,
 * which has no figure and is never given one. Where a report has both, the reading is the one said: it
 * says more.
 */
export type ThinIceWarning = ThinIce | { markedBy: MarkedBy };

/** The bold start of the warning, whichever brought it. */
export const thinIceWarningLead = (warning: ThinIceWarning, units: Units = 'us'): string =>
  'markedBy' in warning
    ? `Thin ice marked ${byWhom(warning.markedBy, 'that day')}.`
    : thinIceLead(warning, units);

/** The mark on a card when it's the author's mark that brings it. The card says whose already. */
export const THIN_ICE_MARKED = 'Thin ice marked';

/** A compact row's thin-ice mark, or `null`: which says nothing about the ice (D3). */
export const thinIceLabel = (
  row: { thinIce?: ThinIce | null | undefined; thinIceMarked?: boolean | undefined },
  units: Units = 'us',
): string | null =>
  row.thinIce ? thinIceMark(row.thinIce, units) : row.thinIceMarked ? THIN_ICE_MARKED : null;

/**
 * The one line for the rest of a lake's hazards, as its page has them now: `4 more known hazards on Lake
 * Morey`. *More* only where the report lists some itself. `null` with none, which says nothing (D3).
 */
export function otherHazardsLine({
  onLake,
  listed,
  atLeast = false,
  lakeName,
}: {
  /** Every hazard the lake's page shows now. */
  onLake: readonly string[];
  /** The ones this report shows, its author's or answered about: not counted again. */
  listed: readonly string[];
  /** The lake has more than were read. */
  atLeast?: boolean;
  /** Absent for a lake nobody has named. */
  lakeName?: string | undefined;
}): string | null {
  const shown = new Set(listed);
  const others = onLake.filter((id) => !shown.has(id)).length;
  if (others === 0) return null;
  const count = `${others}${atLeast ? '+' : ''}`;
  const hazards = others === 1 && !atLeast ? 'hazard' : 'hazards';
  return `${count} ${listed.length > 0 ? 'more ' : ''}known ${hazards} on ${lakeName ?? 'this lake'}`;
}
