import type { LatLng } from '@skating/core';
import { useState } from 'react';

import type { BBoxLike } from '@/lib/mapSurface';
import { boundsKeyOf, stretchedTo } from './bodyMapFraming';

/**
 * How far the camera may go when a tool's point is past the body's own reach (a trailhead lot over a
 * mile off, pasted or being moved): out to it, for as long as this body is open, so its dot can be
 * seen and dragged. `null` while nothing has been.
 */
export function useStretch(
  bbox: BBoxLike,
  points: readonly (LatLng | null | undefined)[],
): BBoxLike | null {
  const key = boundsKeyOf(bbox);
  const [held, setHeld] = useState<{ key: string; box: BBoxLike | null }>({ key, box: null });
  const box = points.reduce<BBoxLike | null>(
    (reach, p) => (p ? stretchedTo(bbox, reach, p) : reach),
    held.key === key ? held.box : null,
  );
  if (held.key !== key || held.box !== box) setHeld({ key, box });
  return box;
}
