import type { NotificationTarget, NotificationView } from '@skating/core';
import type { Href } from 'expo-router';
import { skateDoorHref } from './watchSkates';

/**
 * Where a notification's tap goes on mobile (A08 §1.3). `describeNotification` hands back a
 * platform-neutral target; this is the one place it becomes an Expo Router href.
 *
 * `unreported_skates` opens the report sheet from the skate the row names (B09 §5.3), when the row
 * names one on a lake; one on water no lake matched goes to the You tab, where `UnreportedSkates`
 * offers to add the lake from the track. `flags` has nowhere honest to go (the flagger isn't owed
 * the target, A08 §2.3), so it stays untappable.
 */
export function notificationRoute(
  target: NotificationTarget | null,
  view: NotificationView,
): Href | null {
  switch (target?.kind) {
    case 'report':
      return { pathname: '/report/[id]', params: { id: target.id } };
    case 'hazard':
      return { pathname: '/hazard/[id]', params: { id: target.id } };
    case 'bounty':
      return { pathname: '/bounty/[id]', params: { id: target.id } };
    case 'water':
      return { pathname: '/water/[id]', params: { id: target.id } };
    case 'unreported_skates':
      return view.type === 'activity_detected' && view.body !== null
        ? skateDoorHref(view.activityId)
        : '/you';
    case 'flags':
    case undefined:
      return null;
  }
}
