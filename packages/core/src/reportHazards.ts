/**
 * **What a report says of the hazards on its lake** (D655): which marks count as its author's of that day,
 * and the words for them and for everybody else's. Read by the web, the phone and the server, so a card and
 * the open report can't tell it two ways.
 *
 * ⚠ **None is never said (D3).** A report with no hazards of its own, on a lake with none marked, says
 * nothing at all about either: only what is there gets a line.
 */

import { type ThinIce, thinIceLead, thinIceMark } from './thinIce';
import { HAZARD_TYPE_LABELS, type HazardType } from './types';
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
 * named: their account is gone, or the reader blocked them. Somebody they blocked reads an ordinary report,
 * with the name its byline already gives (D719). The hazard is listed all the same (D3).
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

/**
 * Over the hazards the author marked on this lake that day, and not in the report: `Also marked by Pat`.
 * With none of the report's listed above them, "also" would follow nothing: `Marked by Pat`.
 */
export const alsoMarkedLabel = (by: MarkedBy, { first }: { first: boolean }): string =>
  `${first ? 'Marked' : 'Also marked'} ${byWhom(by, 'that day')}`;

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
 * Which hazard a card names when there isn't room for them all: how badly it goes for somebody who doesn't
 * see it. Water under a skater first, then ice that gives way, then what trips them. An order to draw
 * names in and nothing more: nothing here says any of them is minor.
 */
export const HAZARD_TYPES_WORST_FIRST = [
  'open_water',
  'thin_ice',
  'thawed_rotten',
  'spring_current',
  'gas_hole',
  'drain_hole',
  'wind_hole',
  'slush_hole',
  'reef_hole',
  'wet_crack',
  'pressure_ridge',
  'ice_heave',
  'overflow_slush',
  'shell_area',
  'air_pockets',
  'drilled_hole',
  // A way across, not a danger (`isPassageMarker`): a card is never sent one.
  'ridge_crossing',
] as const satisfies readonly HazardType[];

/** How many kinds a card names before it counts the rest. */
export const CARD_HAZARD_NAMES = 2;

/** On a row whose report's hazards couldn't all be read, in place of a silence that reads as none (D3). */
export const MAY_HAVE_HAZARDS = 'May have hazards' as const;
/** The same, beside some that were. */
export const MAY_HAVE_MORE_HAZARDS = 'May have more hazards' as const;

/**
 * The hazards a card names: `Open water / lead`, `Pressure ridge`, and `3 more hazards`. The worst come
 * first and the rest are counted, never dropped. Thin ice is left to its own mark, which every card with it
 * wears. Empty with none, which says nothing (D3). `unread`: some couldn't be read.
 */
export function cardHazardLabels(types: readonly HazardType[] = [], unread = false): string[] {
  const told: readonly HazardType[] = types.filter((type) => type !== 'thin_ice');
  const kinds = HAZARD_TYPES_WORST_FIRST.filter((type) => told.includes(type));
  // One left over is named: its name takes no more room than saying there's one more.
  const named = kinds.slice(0, kinds.length === CARD_HAZARD_NAMES + 1 ? 3 : CARD_HAZARD_NAMES);
  const rest = told.filter((type) => !named.some((kind) => kind === type)).length;
  return [
    ...named.map((type) => HAZARD_TYPE_LABELS[type]),
    ...(rest > 0 ? [`${rest} more ${rest === 1 ? 'hazard' : 'hazards'}`] : []),
    ...(unread ? [told.length > 0 ? MAY_HAVE_MORE_HAZARDS : MAY_HAVE_HAZARDS] : []),
  ];
}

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
  const on = `on ${lakeName ?? 'this lake'}`;
  if (others === 0) {
    // All that was read is listed here already, and the lake has more.
    return atLeast ? `${listed.length > 0 ? 'More known' : 'Known'} hazards ${on}` : null;
  }
  const count = `${others}${atLeast ? '+' : ''}`;
  const hazards = others === 1 && !atLeast ? 'hazard' : 'hazards';
  return `${count} ${listed.length > 0 ? 'more ' : ''}known ${hazards} ${on}`;
}

/**
 * In that line's place where what's around the report couldn't be read: a server older than the app, a read
 * that ran out of time. A report with no line would read as a lake with nothing else on it (D3).
 */
export function unreadHazardsLine(listed: number, lakeName?: string): string {
  return `There may be ${listed > 0 ? 'more ' : ''}known hazards on ${lakeName ?? 'this lake'}`;
}
