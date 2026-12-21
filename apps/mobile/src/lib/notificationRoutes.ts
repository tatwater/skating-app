import type { NotificationTarget, NotificationView } from '@skating/core';
import type { Href } from 'expo-router';
import { skateOfTarget } from './skateInvitePush';
import { skateDoorHref } from './watchSkates';

/**
 * Where a notification's tap goes on mobile (A08 §1.3). `describeNotification` hands back a
 * platform-neutral target; this is the one place it becomes an Expo Router href.
 *
 * `unreported_skates` opens the report sheet from the held skate the target names (B09 §5.3), a
 * watch skate's invitation; a target that names none (a skate this phone recorded) goes to the You
 * tab as before, where `UnreportedSkates` lists it and can add its lake from the track. The skate
 * door's link carries the moment it was built, so a caller that holds one across taps re-mints it
 * on press (`restampDoor`). `flags` has nowhere honest to go (the flagger isn't owed the target,
 * A08 §2.3), so it stays untappable.
 */
export function notificationRoute(
  target: NotificationTarget | null,
  _view: NotificationView,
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
    case 'unreported_skates': {
      const skate = skateOfTarget(target);
      return skate === null ? '/you' : skateDoorHref(skate);
    }
    case 'flags':
    case undefined:
      return null;
  }
}
