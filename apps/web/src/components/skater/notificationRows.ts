import {
  describeNotification,
  type NotificationActors,
  type NotificationType,
  type NotificationView,
  skateDoorPath,
  type Units,
  yearIfOld,
} from '@skating/core';

import { notificationHref } from '@/lib/notificationTargets';

/**
 * The bell's rows (boards 3.21–3.23), from the resolved notifications the inbox query returns. The
 * sentence comes from `@skating/core`'s `describeNotification` — the one home of notification copy,
 * shared with mobile — and the target from `lib/notificationTargets`; this module only adds what
 * the dropdown draws: the leading mark, the short time, and which group a row sits in.
 */

/** The glyph tile's picture, by what the notification is about. */
export type NotificationIcon = 'hazard' | 'clock' | 'report' | 'bounty' | 'flag' | 'bell';

export type NotificationMark =
  /** Someone did something: their face. */
  | { kind: 'person'; name: string; imageUrl?: string }
  /** Something happened: a glyph in a square tile, red for a hazard. */
  | { kind: 'icon'; icon: NotificationIcon; tone?: 'bad' };

export interface NotificationRowModel {
  id: string;
  title: string;
  detail?: string;
  /** "12 m", "1 h", "Fri", "9 Jan". */
  when: string;
  unread: boolean;
  mark: NotificationMark;
  /** Where a press goes; `null` for a row with nowhere honest to go (shown, not a link). */
  href: string | null;
  /** The type `notification_opened` reports. */
  kind: NotificationType | null;
}

function personMark(actors: NotificationActors): NotificationMark {
  return {
    kind: 'person',
    name: actors.names[0] ?? 'Someone',
    ...(actors.imageUrl !== undefined ? { imageUrl: actors.imageUrl } : {}),
  };
}

/** The leading mark for a view. */
export function notificationMark(view: NotificationView): NotificationMark {
  switch (view.type) {
    case 'report_commented':
      return personMark(view.actors);
    case 'report_rated':
      return view.kind === 'thumb' ? personMark(view.actors) : { kind: 'icon', icon: 'report' };
    case 'accident_report':
    case 'hazard_confirmation':
      return { kind: 'icon', icon: 'hazard', tone: 'bad' };
    case 'activity_detected':
      return { kind: 'icon', icon: 'clock' };
    case 'bounty_request':
    case 'bounty_answered':
      return { kind: 'icon', icon: 'bounty' };
    case 'content_flag_resolved':
      return { kind: 'icon', icon: 'flag' };
    case 'moderator_decision':
      // A moderator's word on something the skater posted (an access alert, a report) wears the
      // flag ruling's mark; on something they filed (an ask, a drawing), the filed page's.
      return {
        kind: 'icon',
        icon: ['accessAlert', 'report', 'comment'].includes(view.about) ? 'flag' : 'report',
      };
    case 'favorite_report':
    case 'great_report_nearby':
    case 'thin_ice_report':
      // Thin ice wears the hazard's mark, whichever way it reached them; the words beside it say why.
      return view.thinIce
        ? { kind: 'icon', icon: 'hazard', tone: 'bad' }
        : { kind: 'icon', icon: 'report' };
    case 'nearby_report_digest':
      return { kind: 'icon', icon: 'report' };
    case 'support_email_received':
    case 'unknown':
      return { kind: 'icon', icon: 'bell' };
  }
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * The row's short time, as the board writes it: minutes and hours while it's recent, the weekday
 * within the week, then the date, with its year once it's old.
 */
export function notificationWhen(createdAt: number, now: number, timeZone?: string): string {
  const diff = Math.max(0, now - createdAt);
  if (diff < MINUTE) return 'now';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} m`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} h`;
  const zone = timeZone ? { timeZone } : {};
  if (diff < 7 * DAY)
    return new Date(createdAt).toLocaleDateString('en-US', { weekday: 'short', ...zone });
  const d = new Date(createdAt);
  const day = d.toLocaleDateString('en-US', { day: 'numeric', ...zone });
  const month = d.toLocaleDateString('en-US', { month: 'short', ...zone });
  const { year } = yearIfOld(createdAt, now, timeZone);
  return `${day} ${month}${year ? ` ${d.toLocaleDateString('en-US', { year, ...zone })}` : ''}`;
}

/**
 * Where a row goes. A recorded skate asks "Add a report?", so it opens the New report sheet on
 * that lake (D242's `?post=new&postBody=`) rather than only the lake page; a watch's skate opens
 * its own door, the sheet filled in from the skate (`skateDoorPath`).
 */
export function notificationRowHref(view: NotificationView): string | null {
  const { target } = describeNotification(view);
  if (target?.kind === 'unreported_skates' && target.activityId !== undefined) {
    return skateDoorPath(target.activityId);
  }
  const to = notificationHref(target, view);
  if (to === null) return null;
  const path = to.to.replace('$id', encodeURIComponent(to.params.id));
  if (view.type === 'activity_detected' && view.body) {
    const id = encodeURIComponent(view.body.id);
    return `${path}?post=new&postBody=${id}`;
  }
  return path;
}

/**
 * The rows for a page of views. `newThisVisit` holds the ids this opening stamped read: they stay
 * drawn as new until the plate closes — the inbox's rule, so a row doesn't lose its wash the
 * moment the mark lands.
 */
export function notificationRows(
  views: readonly NotificationView[],
  newThisVisit: ReadonlySet<string>,
  now: number,
  timeZone?: string,
  units: Units = 'us',
): NotificationRowModel[] {
  return views.map((view) => {
    const { title, detail } = describeNotification(view, {
      ...(timeZone ? { timeZone } : {}),
      now,
      units,
    });
    return {
      id: view.id,
      title,
      ...(detail ? { detail } : {}),
      when: notificationWhen(view.createdAt, now, timeZone),
      unread: view.readAt === undefined || newThisVisit.has(view.id),
      mark: notificationMark(view),
      href: notificationRowHref(view),
      kind: view.type === 'unknown' ? null : view.type,
    };
  });
}

/** New first, then Earlier; an empty group is left out. */
export function notificationGroups(
  rows: readonly NotificationRowModel[],
): { id: 'new' | 'earlier'; label: string; rows: NotificationRowModel[] }[] {
  const fresh = rows.filter((r) => r.unread);
  const earlier = rows.filter((r) => !r.unread);
  return [
    { id: 'new' as const, label: 'New', rows: fresh },
    { id: 'earlier' as const, label: 'Earlier', rows: earlier },
  ].filter((g) => g.rows.length > 0);
}
