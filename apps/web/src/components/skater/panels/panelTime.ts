/**
 * The cards' clock words, in the viewer's own zone. Coarse on purpose: an observation's age is a
 * confidence signal, not a measurement (D3), so nothing here is finer than a minute and nothing past
 * a day says the hour unless the line asks for it.
 */

import {
  evidenceClause,
  type HazardEvidence,
  type HazardSightings,
  lastSeenClause,
  type MarkedBy,
  nobodyElseClause,
  runtimeTimeZone,
  saysLastSeen,
  skateTimeRange,
  yearIfOld,
  zonedParts,
} from '@skating/core';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Calendar days between two instants (0 = the same day), in the viewer's zone or the one given. */
export function daysBetween(earlier: number, later: number, timeZone?: string): number {
  if (timeZone !== undefined) {
    const [from, to] = [earlier, later].map((ms) => {
      const { year, month, day } = zonedParts(ms, timeZone);
      return Date.UTC(year, month - 1, day);
    }) as [number, number];
    return Math.round((to - from) / DAY);
  }
  return Math.round((startOfDay(later) - startOfDay(earlier)) / DAY);
}

/** "11:40 AM". */
export function clockLabel(ms: number): string {
  return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(ms);
}

/** "Jan 4", or "Jan 4, 2026" once it could be read as this winter's. */
function dateLabel(ms: number, now: number, timeZone?: string): string {
  const options = { month: 'short', day: 'numeric', ...yearIfOld(ms, now), timeZone } as const;
  return new Intl.DateTimeFormat('en-US', options).format(ms);
}

/** "Today", "Yesterday", "Thursday" inside the week, then "Jan 4". The viewer's day, unless a zone is given. */
export function dayLabel(ms: number, now: number, timeZone?: string): string {
  const days = daysBetween(ms, now, timeZone);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(ms);
  return dateLabel(ms, now, timeZone);
}

/** The day inside a sentence: "today", "yesterday", "Thursday", "Jan 4". */
export function dayInSentence(ms: number, now: number): string {
  const day = dayLabel(ms, now);
  return day === 'Today' || day === 'Yesterday' ? day.toLowerCase() : day;
}

/**
 * When a hazard was seen, and when it was posted if that was a later day: a crack from Thursday's
 * skate written up on Saturday says both.
 */
export function hazardWhen(
  { firstReportedAt, createdAt }: { firstReportedAt: number; createdAt: number },
  now: number,
): string {
  const seen = dayInSentence(firstReportedAt, now);
  return daysBetween(firstReportedAt, createdAt) > 0
    ? `Seen ${seen}, posted ${dayInSentence(createdAt, now)}`
    : `Reported ${seen}`;
}

/**
 * When it was seen and by whom: "Seen Monday, posted Wednesday by Noreen", the words its own page has.
 * Somebody who can't be named to this reader is said to be somebody: "First seen Monday by another skater".
 */
export function hazardWhenBy(
  hazard: { firstReportedAt: number; createdAt: number },
  now: number,
  by?: MarkedBy,
): string {
  const when = hazardWhen(hazard, now);
  if (by === undefined) return when;
  if ('own' in by) return `${when} by you`;
  return by.name === null
    ? `First seen ${dayInSentence(hazard.firstReportedAt, now)} by another skater`
    : `${when} by ${by.name}`;
}

/**
 * The day a hazard was last seen, when that's later than the day it was first: "today", "Thursday".
 * `null` when the first day is the whole story.
 */
export function lastSeenDay(
  { firstReportedAt, lastSeenAt }: { firstReportedAt: number; lastSeenAt: number },
  now: number,
): string | null {
  return daysBetween(firstReportedAt, lastSeenAt) > 0 ? dayInSentence(lastSeenAt, now) : null;
}

/** What a hazard's sentence is said from: its page's view and the lake's list both carry it. */
export interface HazardStory extends HazardEvidence, HazardSightings {
  firstReportedAt: number;
  createdAt: number;
  lastConfirmedAt: number;
  clusterLastConfirmedAt?: number;
}

/**
 * **When a hazard was seen and by how many, in the one sentence everybody says it in**: its page, the
 * lake's list and the map's *which one?*. With nobody standing behind it, a later sighting says whose it was:
 * even on the day it was posted, once somebody else has seen it.
 *
 * `who` is what only the page has: the reporter's name, and the confirmers' where they may be shown.
 */
export function hazardSentence(
  h: HazardStory,
  now: number,
  who: { reporter?: string | undefined; evidence?: string | null } = {},
): string {
  const lastSeenAt = h.clusterLastConfirmedAt ?? h.lastConfirmedAt;
  const last = saysLastSeen(h, h.firstReportedAt, lastSeenAt)
    ? dayInSentence(lastSeenAt, now)
    : lastSeenDay({ firstReportedAt: h.firstReportedAt, lastSeenAt }, now);
  const evidence = who.evidence === undefined ? evidenceClause([], h) : who.evidence;
  return [
    hazardWhenBy(h, now, who.reporter === undefined ? undefined : { name: who.reporter }),
    last === null ? null : lastSeenClause(last, evidence === null ? h : {}),
    evidence ?? nobodyElseClause(h),
  ]
    .filter((part) => part !== null)
    .join(' · ');
}

/**
 * The short form a row's corner carries: "just now", "25 min", "3 h", "Thu", "Jan 4".
 *
 * Under a day is always counted in hours, even across midnight. This used to also require the same
 * calendar day, which meant a report that ended at 11 PM read "Fri" to anyone looking at 12:30 AM
 * — ninety minutes old, cornered as though it were days old, on the one signal the card exists to
 * carry (D3: age is a confidence signal). The day words belong to `dayLabel` and `whenLabel`,
 * which still say "Yesterday" where that is the true answer; a corner's job is the age.
 */
export function ageLabel(ms: number, now: number): string {
  const diff = now - ms;
  if (diff < MINUTE) return 'just now';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} min`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} h`;
  const days = daysBetween(ms, now);
  if (days < 7) return new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(ms);
  return dateLabel(ms, now);
}

/**
 * How long ago something was done, at the end of a sentence: "just now", "25 minutes ago", "2 hours ago",
 * then the day it was. For what somebody did to a mark, never for how recently ice was seen.
 */
export function agoInSentence(ms: number, now: number): string {
  const diff = now - ms;
  if (diff < MINUTE) return 'just now';
  if (diff >= DAY) return dayInSentence(ms, now);
  const [count, unit] =
    diff < HOUR ? [Math.floor(diff / MINUTE), 'minute'] : [Math.floor(diff / HOUR), 'hour'];
  return `${count} ${unit}${count === 1 ? '' : 's'} ago`;
}

/** The day in a corner: "Today", "Thu" inside the week, then "Jan 4". */
export function cornerDay(ms: number, now: number): string {
  const days = daysBetween(ms, now);
  if (days <= 0) return 'Today';
  if (days < 7) return new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(ms);
  return dateLabel(ms, now);
}

/** A report's corner: "Today · 11:40 AM", "Thu · 3:15 PM", "Jan 4 · 9:05 AM". */
export function whenLabel(ms: number, now: number): string {
  return `${cornerDay(ms, now)} · ${clockLabel(ms)}`;
}

/**
 * A skate's day and hours, in `whenLabel`'s words: "Thu" and "9:40–11:40 AM", or when it ended alone
 * ("3:15 PM") if the start wasn't given. One that ran past midnight names both its days: "Thu–Fri".
 */
export function skateWhen(
  { start, end }: { start?: number | undefined; end: number },
  now: number,
): { day: string; hours: string } {
  const from = start !== undefined && start < end ? start : end;
  const last = cornerDay(end, now);
  return {
    day: daysBetween(from, end) === 0 ? last : `${cornerDay(from, now)}–${last}`,
    hours: skateTimeRange(from, end, runtimeTimeZone()),
  };
}

/** When something started, in a sentence: "11:40 AM" today, "yesterday, 9:06 AM", "Monday, 9:06 AM". */
export function sinceLabel(ms: number, now: number): string {
  const day = dayLabel(ms, now);
  if (day === 'Today') return clockLabel(ms);
  return `${day === 'Yesterday' ? 'yesterday' : day}, ${clockLabel(ms)}`;
}

/**
 * How long an ask stays open: "Expires in 5 days". Whole days and hours still left, never rounded
 * up, and the one rule everywhere a bounty says it, so its card and its own page can't disagree.
 */
export function expiresLabel(expiresAt: number, now: number): string {
  const left = expiresAt - now;
  if (left <= 0) return 'Expiring';
  if (left < HOUR) return 'Expires within the hour';
  const [count, unit] =
    left < DAY ? [Math.floor(left / HOUR), 'hour'] : [Math.floor(left / DAY), 'day'];
  return `Expires in ${count} ${unit}${count === 1 ? '' : 's'}`;
}
