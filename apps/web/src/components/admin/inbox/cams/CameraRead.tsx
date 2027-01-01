import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import type { ReactNode } from 'react';

import { SkeletonBlock } from '@/components/kit/skeleton';
import { useRole } from '@/lib/useRole';
import type { StaffCam } from '../../cams/camTypes';
import { isFailed, type Loadable, read, useConsoleReadSet } from '../../reads/consoleReads';
import { ReadNote } from '../../reads/ReadNote';
import { CAM_WORDS as W } from './ticketCams';

/** One camera as staff read it. `null` is deleted. */
export function useStaffCam(cameraId: Id<'lakeCams'> | null): Loadable<StaffCam | null> {
  const may = useRole().can('body.read');
  return useConsoleReadSet({
    cam: may && cameraId !== null ? read(api.lakeCamsStaff.get, { cameraId }) : null,
  }).reads.cam;
}

/** A camera's read, drawn: on its way, failed, deleted, or `children` with it. */
export function CameraRead({
  cam,
  children,
}: {
  cam: Loadable<StaffCam | null>;
  children: (cam: StaffCam) => ReactNode;
}) {
  if (isFailed(cam)) return <ReadNote reads={[cam]}>{W.readFailed}</ReadNote>;
  if (cam === undefined) {
    return <SkeletonBlock aria-label="Loading the camera" className="aspect-video w-full" />;
  }
  if (cam === null) return <p className="m-0 text-row leading-body text-fg2">{W.gone}</p>;
  return children(cam);
}
