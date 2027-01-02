import { type CameraStanding, cameraStanding } from '@skating/core';

import type { StaffCam } from './camTypes';

/** What skaters may get of a camera, from the row staff read: its picture, only a link, or nothing. */
export function standingOf(camera: StaffCam['camera']): CameraStanding {
  const { source } = camera;
  const mayNotFetch =
    source.kind === 'still' && source.from === 'address' && source.robotsDisallowed === true;
  return cameraStanding({ ...camera, kind: source.kind, mayNotFetch });
}
