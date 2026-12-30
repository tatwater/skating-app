import { thinIceMark as markOf, type ThinIce, type Units } from '@skating/core';

/**
 * The mark on a row that isn't core's report card (a bounty's candidate): `Thin ice: 1.5″`, as
 * `buildFeedCardView` says it, or `null` with none. No mark says nothing about the ice (D3).
 */
export function thinIceMark(thin: ThinIce | null | undefined, units: Units = 'us'): string | null {
  return thin ? markOf(thin, units) : null;
}

/**
 * Said to the author wherever they can share a post that carries the warning: the group's email says
 * it too, and nothing we add to their words goes out without their knowing.
 */
export const THIN_ICE_EMAIL_NOTE = 'Gli adds a note about thin ice to the email.';
