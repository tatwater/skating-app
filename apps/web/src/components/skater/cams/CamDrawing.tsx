import { ringsToPath, viewWedgePath } from '@skating/core';
import type { MultiPolygon, Polygon } from 'geojson';
import { useMemo } from 'react';
import { CamMark } from '@/components/kit/map-marks';
import { camDrawing, DRAWING } from './camGeometry';
import { offWord } from './camWords';
import type { LakeCamView } from './useLakeCams';

export type LakeOutline = Polygon | MultiPolygon;

/** The mark's box and the wedge's reach, in the drawing's units: small beside a picture, larger in a row. */
const SCALE = { pane: { mark: 24, reach: 32 }, thumb: { mark: 52, reach: 62 } };

/**
 * Our own drawing of the lake, where a camera has no picture to show: the shore, and where it stands
 * and looks once somebody has vouched for that. Decoration: the words beside it say what it is.
 */
export function CamDrawing({
  cam,
  outline,
  size = 'pane',
}: {
  cam: Pick<LakeCamView, 'pin' | 'facing' | 'shows'>;
  outline: LakeOutline | null;
  size?: keyof typeof SCALE;
}) {
  const { pin, facing } = cam;
  const lng = pin?.lng;
  const lat = pin?.lat;
  const drawing = useMemo(
    () =>
      outline && camDrawing(outline, lng === undefined || lat === undefined ? null : { lng, lat }),
    [outline, lng, lat],
  );
  const { mark, reach } = SCALE[size];
  const off = cam.shows.as === 'off' && offWord(cam.shows) === 'Off';
  const at = drawing && pin ? drawing.projection.toXY([pin.lng, pin.lat]) : null;
  return (
    <svg
      aria-hidden="true"
      data-slot="cam-drawing"
      viewBox={`0 0 ${DRAWING.width} ${DRAWING.height}`}
      preserveAspectRatio="xMidYMid slice"
      className="block size-full bg-raise"
    >
      {drawing && (
        <path
          d={ringsToPath(drawing.rings, drawing.projection)}
          fillRule="evenodd"
          vectorEffect="non-scaling-stroke"
          className="fill-(--depth-0) stroke-(--depth-0-index)"
        />
      )}
      {at && (
        <g transform={`translate(${at[0].toFixed(1)} ${at[1].toFixed(1)})`}>
          {facing && !off && (
            <path
              data-slot="cam-drawing-wedge"
              d={viewWedgePath(facing, reach)}
              vectorEffect="non-scaling-stroke"
              className="fill-fg/20 stroke-fg/55"
            />
          )}
          <CamMark off={off} x={-mark / 2} y={-mark / 2} width={mark} height={mark} />
        </g>
      )}
    </svg>
  );
}
