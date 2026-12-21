import { makeFunctionReference } from 'convex/server';
import type { SkateForSheetAnswer } from './watchSkates';

/**
 * **Stamping a held skate as opened in the sheet** (B09 §7.1), so no evening reminder follows a
 * sheet the person has already seen. The server's half owns the mutation
 * (`deliveries.markSkateSheetOpened`, for the skate's owner only, safe to call twice). Until it is
 * in this branch's generated api it is named here by its path; once it is, the reference below
 * becomes `api.deliveries.markSkateSheetOpened` and nothing else changes.
 */
export const MARK_SKATE_SHEET_OPENED = makeFunctionReference<
  'mutation',
  { activityId: string },
  null
>('deliveries:markSkateSheetOpened');

/** How the door sends the stamp: the Convex client's `mutation`, bound to the reference above. */
export type MarkSkateSheetOpened = (args: { activityId: string }) => Promise<unknown>;

/**
 * Stamp the skate once its sheet opens: only when the server answered `postable`, never for a
 * skate that is gone, posted from or too old. A failed stamp costs only that quiet, never the
 * sheet, so it is not awaited and its failure is dropped.
 */
export function stampOpenedSheet(answer: SkateForSheetAnswer, mark: MarkSkateSheetOpened): void {
  if (answer.state !== 'postable') return;
  void mark({ activityId: answer.activityId }).catch(() => {});
}
