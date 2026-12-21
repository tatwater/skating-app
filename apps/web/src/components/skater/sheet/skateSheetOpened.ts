/**
 * **The sheet is open on a held skate**: stamp it, so no evening reminder follows for a skate the
 * person has already started a report from. Called once a skate answers *postable* and the sheet
 * opens on it, from the skate door or *Which lake?*.
 *
 * The mutation is the reminders' own and lands with them, so this module holds its one reference by
 * name until it does. When `deliveries.markSkateSheetOpened` is in the generated `api`, swap the
 * reference below for `api.deliveries.markSkateSheetOpened`; nothing else changes.
 *
 * Fire and forget: the stamp only quiets a reminder, so a failed one (offline, or a deployment that
 * doesn't have the mutation yet) is never the person's problem and never stops the sheet.
 */

import type { ConvexReactClient } from 'convex/react';
import { makeFunctionReference } from 'convex/server';

export const markSkateSheetOpenedRef = makeFunctionReference<
  'mutation',
  { activityId: string },
  null
>('deliveries:markSkateSheetOpened');

export function markSkateSheetOpened(
  convex: Pick<ConvexReactClient, 'mutation'>,
  activityId: string,
): void {
  convex.mutation(markSkateSheetOpenedRef, { activityId }).catch(() => {});
}
