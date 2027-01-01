/**
 * **Which cameras keep their lake active through the July rollover** (D740): the one rule, asked by the
 * rollover, its preview and the console. Like a saved put-in, a camera only keeps an active lake
 * active; it never brings one back.
 */

import { CAMERA_HOLDS_LAKE_MS } from './settings';
import { type CameraFound, type CameraRights, cameraStanding, latestSeen } from './shows';

/**
 * Whether this camera keeps its lake active at the rollover of `july`, a 1 July. It does while skaters can
 * find it, dark or not, unless by then it hadn't worked for a year ({@link CAMERA_HOLDS_LAKE_MS}) or was
 * never seen working. We can't check a link's camera, so a link counts until staff say it's off.
 *
 * **The year is always counted back from `july`,** whatever day it's asked: the pass takes days and its
 * failures are tried again for weeks, and a camera must not lapse between the preview and its turn. One seen
 * since (up to `now`) counts as well.
 *
 * One its owner asked us to take down doesn't count, though it may still be listed as a link. One whose
 * owner's terms forbid showing it was only ever a link, and counts as one.
 */
export function cameraHoldsLake(
  camera: CameraRights & CameraFound,
  july: number,
  now: number,
): boolean {
  const standing = cameraStanding(camera);
  if (standing === 'hidden') return false;
  if (camera.ownerNo !== undefined && camera.ownerNo.how !== 'terms') return false;
  if (standing === 'link' && camera.saidOff === undefined) return true;
  const upTo = Math.max(july, now);
  const seen = latestSeen(upTo, camera.confirmedAt, camera.changedAt, camera.lastSeenAt);
  return seen !== null && july - seen < CAMERA_HOLDS_LAKE_MS;
}
