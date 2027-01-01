import { useMemo } from 'react';
import { camsMapSpec } from '../map/mapSpec';
import { useMapSpec } from '../map/useMapSpec';
import type { LakeCamView } from './useLakeCams';

/** What the map does while a lake's cameras are open: the open one's mark lit, and kept in view. */
export function CamsMap({
  waterBodyId,
  subAreaId,
  cam,
  onOpenCams,
}: {
  waterBodyId: string;
  subAreaId?: string | undefined;
  cam: LakeCamView | undefined;
  onOpenCams: (ids?: readonly string[]) => void;
}) {
  const id = cam?._id;
  const spec = useMemo(() => camsMapSpec(waterBodyId, subAreaId, id), [waterBodyId, subAreaId, id]);
  useMapSpec(spec, { slot: 'flow', onOpenCams });
  return null;
}
