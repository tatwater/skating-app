/**
 * **The invitation to report on a watch skate, and its one evening reminder** (B09 §5): when each
 * goes, the door both open, and the names the phone's push handling is built against. One settings
 * block holds every hour and delay, so the timing is tuned here and nowhere else.
 *
 * - **The invitation** goes about {@link DELIVERY_INVITE}`.settleMs` after the skate arrives, at the
 *   first sweep past that (the sweep runs every `sweepEveryMinutes`).
 * - **The reminder** goes once, on the evening of the day the invitation went, at the first sweep at
 *   or after `reminderHour` in the lake's own zone, and only when the invitation went at least
 *   `reminderLeadMs` before then. An invitation sent later than that gets no reminder at all: never
 *   one the next morning. A sweep that can't send it within `reminderLateMs` of the hour lets it go.
 *   Nothing here decides whether the person still wants it (a dismissal, the sheet opened, a post):
 *   the server asks that at the moment it would send.
 */

import { yearIfOld, zonedInstantOnDayOf, zonedParts } from './zonedTime';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** Every hour and delay of the invitation and its reminder. */
export const DELIVERY_INVITE = {
  /** How long after a skate arrives its invitation goes: time for a second copy to land first. */
  settleMs: 15 * MINUTE_MS,
  /** How often the invitation sweep runs (its cron's schedule). */
  sweepEveryMinutes: 5,
  /** The evening hour the reminder goes at, in the lake's own zone (0–23). */
  reminderHour: 19,
  /** How long before that hour the invitation must have gone for a reminder to follow it. */
  reminderLeadMs: 2 * HOUR_MS,
  /** How long past the hour a late sweep may still send it; past that it is let go. */
  reminderLateMs: 2 * HOUR_MS,
} as const;

/** The latest arrival an invitation sweep at `now` invites. */
export function inviteDueBefore(now: number): number {
  return now - DELIVERY_INVITE.settleMs;
}

/**
 * **When an invitation's reminder is due**: `reminderHour` on the local day `invitedAt` falls on, in
 * `timeZone`, when the invitation went at least `reminderLeadMs` before it; otherwise `null`, and no
 * reminder follows. `null` too with no zone to read the evening in.
 */
export function reminderDueAt(invitedAt: number, timeZone: string | null): number | null {
  if (timeZone === null) return null;
  const due = zonedInstantOnDayOf(invitedAt, DELIVERY_INVITE.reminderHour * 60, timeZone);
  return invitedAt <= due - DELIVERY_INVITE.reminderLeadMs ? due : null;
}

/** Whether a reminder due at `dueAt` goes at a sweep at `now`: at the hour, and not too late. */
export function reminderSendsNow(dueAt: number, now: number): boolean {
  return now >= dueAt && now < dueAt + DELIVERY_INVITE.reminderLateMs;
}

// ── The words for when ───────────────────────────────────────────────────────────────────────────

const DAY_MS = 24 * HOUR_MS;

/** The calendar day `ms` falls on in `timeZone`, as a count of days, for comparing two days. */
function dayNumber(ms: number, timeZone: string): number {
  const p = zonedParts(ms, timeZone);
  return Math.round(Date.UTC(p.year, p.month - 1, p.day) / DAY_MS);
}

/**
 * **Which day a skate was, as a sentence says it**, read at `now` in `timeZone`: *today*,
 * *yesterday*, *on Saturday* within the week, then *on Jan 9*, with its year once it's old (`yearIfOld`).
 */
export function skateDayWords(startTime: number, now: number, timeZone: string): string {
  const back = dayNumber(now, timeZone) - dayNumber(startTime, timeZone);
  if (back <= 0) return 'today';
  if (back === 1) return 'yesterday';
  const options: Intl.DateTimeFormatOptions =
    back < 7
      ? { weekday: 'long', timeZone }
      : { month: 'short', day: 'numeric', ...yearIfOld(startTime, now, timeZone), timeZone };
  return `on ${new Intl.DateTimeFormat('en-US', options).format(startTime)}`;
}

/** {@link skateDayWords} as a line starts: *Today*, *Yesterday*, *Saturday*, *Jan 9*. */
export function skateDayLabel(startTime: number, now: number, timeZone: string): string {
  const words = skateDayWords(startTime, now, timeZone).replace(/^on /, '');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * **A skate's times**, in `timeZone`: *9:30–11:30 AM*, *11:30 AM–1:10 PM* across noon, or the start
 * alone (*9:30 AM*) with no end after it.
 */
export function skateTimeRange(
  startTime: number,
  endTime: number | undefined,
  timeZone: string,
): string {
  const f = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone });
  const split = (ms: number) => {
    const text = f.format(ms).replace(/\s/g, ' ');
    const at = text.lastIndexOf(' ');
    return { clock: text.slice(0, at), half: text.slice(at + 1) };
  };
  const start = split(startTime);
  if (endTime === undefined || endTime <= startTime) return `${start.clock} ${start.half}`;
  const end = split(endTime);
  return start.half === end.half
    ? `${start.clock}–${end.clock} ${end.half}`
    : `${start.clock} ${start.half}–${end.clock} ${end.half}`;
}

/** The runtime's own zone: the device's, where a line is read on one. */
export function runtimeTimeZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

// ── The skate door ───────────────────────────────────────────────────────────────────────────────

/**
 * The search parameter that opens the report sheet from one of the owner's held watch skates, over
 * whatever skater page is current (the website's skater layout reads it).
 */
export const SKATE_DOOR_PARAM = 'postSkate';

/**
 * **The website's skate door** (B09 §7.1): the address the invitation's button, the bell and the
 * push all open, relative to the website's origin. The sheet asks the server for the skate and
 * fills itself in; opening it stamps the skate, so no reminder follows.
 */
export function skateDoorPath(activityId: string): string {
  return `/latest?${SKATE_DOOR_PARAM}=${encodeURIComponent(activityId)}`;
}

// ── The push ─────────────────────────────────────────────────────────────────────────────────────

/**
 * **The invitation's push, as the phone handles it** (B09 §5.3): the notification category its
 * message is sent under, and the category's two actions. The phone registers the category with these
 * ids and titles at start, and answers each action: *Add a report* opens the track door for the
 * skate, *Not now* dismisses the invitation (`setPromptState(…, 'dismissed')`), which deletes nothing.
 *
 * The message's data is every notification's (`notificationId`, `target`, and `url` when the
 * website's address is set); for a watch skate its `target` is `{ kind: 'unreported_skates',
 * activityId }`, so the phone knows which skate. A build from before this ignores the category and
 * the id, and opens the You tab as it always did.
 */
export const SKATE_INVITE_PUSH = {
  categoryId: 'skateInvite',
  actions: {
    addReport: { id: 'addReport', title: 'Add a report' },
    notNow: { id: 'notNow', title: 'Not now' },
  },
} as const;
