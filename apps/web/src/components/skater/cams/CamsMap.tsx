import { useMemo } from 'react';
import { camsMapSpec } from '../map/mapSpec';
import { useMapSpec } from '../map/useMapSpec';
import type { LakeCamView } from './useLakeCams';

/** What the map does while a lake's cameras are open: the open one's mark lit, and framed beside them. */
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
  const lat = cam?.pin?.lat;
  const lng = cam?.pin?.lng;
  const spec = useMemo(
    () =>
      camsMapSpec(
        waterBodyId,
        subAreaId,
        id === undefined
          ? null
          : { id, pin: lat === undefined || lng === undefined ? null : { lat, lng } },
      ),
    [waterBodyId, subAreaId, id, lat, lng],
  );
  useMapSpec(spec, { slot: 'flow', onOpenCams });
  return null;
}
