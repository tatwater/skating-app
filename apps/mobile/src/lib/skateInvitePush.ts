/**
 * **The skate invitation as a push** (B09 §5.3), the phone's half: the one place that names what
 * the push carries, so the server's half can be matched to it field by field.
 *
 * What the phone reads from a push:
 *
 * - **The notification's category**, `SKATE_INVITE_CATEGORY` (Expo's `categoryId` on the message).
 *   The phone registers it at start with two buttons, *Add a report* and *Not now*; a push without
 *   it shows no buttons and its tap still opens the skate.
 * - **The skate**, by its `activityId`: the data's own `activityId` field, or else the `postSkate`
 *   parameter of the web address in the data's `url` (the website's door into the sheet), so either
 *   shape reaches the same sheet.
 * - Everything else the inbox's pushes already carry (`notificationId`, `target`, `url`) is read as
 *   before; a push that names no skate is routed by its target.
 *
 * What the buttons do: *Add a report* (or a tap on the notification) opens the report sheet from the
 * skate. *Not now* clears the notification and marks the invitation dismissed, which only quiets it:
 * the skate stays in the person's list, at the bottom, while it can still be posted. Nothing a person
 * taps here ever deletes a skate.
 */

/** The category a skate invitation's push carries, registered on the phone at start. */
export const SKATE_INVITE_CATEGORY = 'skate-invitation';

/** The category's two buttons: their ids (what a response names) and their words. */
export const SKATE_INVITE_ACTIONS = {
  addReport: { id: 'add-report', label: 'Add a report' },
  notNow: { id: 'not-now', label: 'Not now' },
} as const;

/**
 * Whether *Not now* brings the app forward. It does, so the dismissal is always sent: a button that
 * leaves the app in the background reaches no code at all once the system has closed the app
 * (Expo's notifications run nothing for it then, short of a background task that would start the
 * app's code for every push that arrives). Brought forward, the app clears the notification, marks
 * the invitation dismissed and goes nowhere.
 */
export const NOT_NOW_OPENS_APP = true;

/** The data field that names the skate. */
export const SKATE_INVITE_DATA_FIELD = 'activityId';

/** The website's door parameter that names the skate (`/latest?postSkate=<activityId>`). */
export const SKATE_DOOR_PARAM = 'postSkate';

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

/** The skate a web address's door names, or `null`. Never throws on a malformed address. */
export function skateFromUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const query = url.split('#')[0]?.split('?')[1];
  if (query === undefined) return null;
  for (const pair of query.split('&')) {
    const [key, value] = pair.split('=');
    if (key !== SKATE_DOOR_PARAM || value === undefined) continue;
    try {
      return asId(decodeURIComponent(value));
    } catch {
      return null;
    }
  }
  return null;
}

/** The skate a push's data names, by its own field first and its web address second, or `null`. */
export function skateOfPush(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null;
  const record = data as Record<string, unknown>;
  return asId(record[SKATE_INVITE_DATA_FIELD]) ?? skateFromUrl(record.url);
}

/** What a response to a skate invitation asks the phone to do. */
export type SkateInviteAnswer =
  | { kind: 'open'; activityId: string }
  | { kind: 'dismiss'; activityId: string };

/**
 * What one notification response means, when it is a skate invitation's: *Not now* dismisses, a
 * tap or *Add a report* opens the sheet. `null` for a push that names no skate, or a button this
 * build doesn't know (left to the inbox's routing).
 */
export function skateInviteAnswer(actionId: string, data: unknown): SkateInviteAnswer | null {
  const activityId = skateOfPush(data);
  if (activityId === null) return null;
  if (actionId === SKATE_INVITE_ACTIONS.notNow.id) return { kind: 'dismiss', activityId };
  if (actionId === SKATE_INVITE_ACTIONS.addReport.id || actionId === DEFAULT_ACTION_ID) {
    return { kind: 'open', activityId };
  }
  return null;
}
