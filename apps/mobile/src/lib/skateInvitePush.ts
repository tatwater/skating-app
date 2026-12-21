/**
 * **The skate invitation as a push** (B09 §5.3), the phone's half: the one place that names what
 * the push carries, so it matches the server's half field by field.
 *
 * The names mirror `SKATE_INVITE_PUSH` in `@skating/core`'s `skateInvite` module, which the
 * server's half adds. Until it lands on this branch they are copied here; once it does,
 * `SKATE_INVITE_PUSH` below becomes a re-export of core's and nothing else changes.
 *
 * What the phone reads from a push:
 *
 * - **The notification's category**, `SKATE_INVITE_PUSH.categoryId` (Expo's `categoryId` on the
 *   message). The phone registers it at start with two buttons, *Add a report* and *Not now*; a
 *   push without it shows no buttons and its tap still opens the skate.
 * - **The skate**, by its `activityId`, on the data's existing `target`: a watch skate's invitation
 *   is `{ kind: 'unreported_skates', activityId }`. The `activityId` is what marks it. A target
 *   without one is routed exactly as before (the You tab), which is also what a build from before
 *   this one does with a target that has one.
 * - The data's other keys (`notificationId`, `url`) are read as before.
 *
 * What the buttons do: *Add a report* (or a tap on the notification) opens the report sheet from the
 * skate. *Not now* clears the notification and marks the invitation dismissed, which only quiets it:
 * the skate stays in the person's list, at the bottom, while it can still be posted. Nothing a person
 * taps here ever deletes a skate.
 */

/** The push's names, as the server's half sends them. */
export const SKATE_INVITE_PUSH = {
  categoryId: 'skateInvite',
  actions: {
    addReport: { id: 'addReport', title: 'Add a report' },
    notNow: { id: 'notNow', title: 'Not now' },
  },
} as const;

/**
 * Whether *Not now* brings the app forward. It does, so the dismissal is always sent: a button that
 * leaves the app in the background reaches no code at all once the system has closed the app
 * (Expo's notifications run nothing for it then, short of a background task that would start the
 * app's code for every push that arrives). Brought forward, the app clears the notification, marks
 * the invitation dismissed and goes nowhere.
 */
export const NOT_NOW_OPENS_APP = true;

/**
 * Expo's id for a tap on the notification itself, rather than one of its buttons
 * (`Notifications.DEFAULT_ACTION_IDENTIFIER`), copied so this module stays pure.
 */
export const DEFAULT_ACTION_ID = 'expo.modules.notifications.actions.DEFAULT';

/** A Convex id as it travels: letters and digits only, so nothing else is handed on as one. */
const ID_SHAPE = /^[A-Za-z0-9]{1,64}$/;

function asId(value: unknown): string | null {
  return typeof value === 'string' && ID_SHAPE.test(value) ? value : null;
}

/**
 * The held skate a notification's target names, or `null`: an `unreported_skates` target that
 * carries an `activityId`. The same target reaches the phone in a push's data and in an inbox row,
 * so both read it here.
 */
export function skateOfTarget(target: unknown): string | null {
  if (typeof target !== 'object' || target === null) return null;
  const record = target as Record<string, unknown>;
  if (record.kind !== 'unreported_skates') return null;
  return asId(record.activityId);
}

/** The held skate a push's data names, or `null`. */
export function skateOfPush(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null;
  return skateOfTarget((data as Record<string, unknown>).target);
}

/** What a response to a skate invitation asks the phone to do. */
export type SkateInviteAnswer =
  | { kind: 'open'; activityId: string }
  | { kind: 'dismiss'; activityId: string };

/**
 * What one notification response means, when it is a skate invitation's: *Not now* dismisses, a
 * tap or *Add a report* opens the sheet. `null` for a push that names no held skate, or a button
 * this build doesn't know (left to the inbox's routing).
 */
export function skateInviteAnswer(actionId: string, data: unknown): SkateInviteAnswer | null {
  const activityId = skateOfPush(data);
  if (activityId === null) return null;
  const { actions } = SKATE_INVITE_PUSH;
  if (actionId === actions.notNow.id) return { kind: 'dismiss', activityId };
  if (actionId === actions.addReport.id || actionId === DEFAULT_ACTION_ID) {
    return { kind: 'open', activityId };
  }
  return null;
}
