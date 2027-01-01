import { useMemo } from 'react';
import { camsMapSpec } from '../map/mapSpec';
import { useMapSpec } from '../map/useMapSpec';
import type { LakeCamView } from './useLakeCams';

/** What the map does while a lake's cameras are open: the open one's mark lit, and kept in view. */
export function CamsMap({
  waterBodyId,
  subAreaId,
  askedSubAreaId,
  cam,
  onOpenCams,
}: {
  waterBodyId: string;
  subAreaId?: string | undefined;
  /** The bay the address names, before the bays are read: the map waits for it (`lakeMapSpec`). */
  askedSubAreaId?: string | undefined;
  cam: LakeCamView | undefined;
  onOpenCams: (ids?: readonly string[]) => void;
}) {
  const id = cam?._id;
  const spec = useMemo(
    () => camsMapSpec(waterBodyId, subAreaId, id, askedSubAreaId),
    [waterBodyId, subAreaId, id, askedSubAreaId],
  );
  useMapSpec(spec, { slot: 'flow', onOpenCams });
  return null;
}
