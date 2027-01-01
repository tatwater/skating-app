/**
 * **Which cameras keep their lake active through the July rollover** (D740): the one rule, asked by the
 * rollover, its preview and the console. Like a saved put-in, a camera only keeps an active lake
 * active; it never brings one back.
 */

import { CAMERA_HOLDS_LAKE_MS } from './settings';
import { type CameraFound, type CameraRights, cameraStanding, latestSeen } from './shows';

/**
 * Whether this camera keeps its lake active at `at`. It does while skaters can find it, dark or not,
 * unless it hasn't worked for a year ({@link CAMERA_HOLDS_LAKE_MS}) or was never seen working. We can't
 * check a link's camera, so a link counts until staff say it's off.
 *
 * One its owner asked us to take down doesn't count, though it may still be listed as a link. One whose
 * owner's terms forbid showing it was only ever a link, and counts as one.
 */
export function cameraHoldsLake(camera: CameraRights & CameraFound, at: number): boolean {
  const standing = cameraStanding(camera);
  if (standing === 'hidden') return false;
  if (camera.ownerNo !== undefined && camera.ownerNo.how !== 'terms') return false;
  if (standing === 'link' && camera.saidOff === undefined) return true;
  const seen = latestSeen(at, camera.confirmedAt, camera.changedAt, camera.lastSeenAt);
  return seen !== null && at - seen < CAMERA_HOLDS_LAKE_MS;
}
