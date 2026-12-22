import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import type { SkateForSheetAnswer } from './watchSkates';

/**
 * **Stamping a held skate as opened in the sheet** (B09 §7.1), so no evening reminder follows a
 * sheet the person has already seen: `skateInvitations.markSkateSheetOpened`, for the skate's owner
 * only and safe to call twice.
 */
export const MARK_SKATE_SHEET_OPENED = api.skateInvitations.markSkateSheetOpened;

/** How the door sends the stamp: the Convex client's `mutation`, bound to the reference above. */
export type MarkSkateSheetOpened = (args: { activityId: Id<'gpsActivities'> }) => Promise<unknown>;

/**
 * Stamp the skate once its sheet opens: only when the server answered `postable`, never for a
 * skate that is gone, posted from or too old. A failed stamp costs only that quiet, never the
 * sheet, so it is not awaited and its failure is dropped.
 */
export function stampOpenedSheet(answer: SkateForSheetAnswer, mark: MarkSkateSheetOpened): void {
  if (answer.state !== 'postable') return;
  void mark({ activityId: answer.activityId as Id<'gpsActivities'> }).catch(() => {});
}
