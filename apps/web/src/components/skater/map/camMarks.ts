/**
 * The open lake's cameras as the map draws them: one mark to a spot, and the way each one looks. Pure:
 * the canvas feeds it the lake's cameras and the zoom, and nothing without a place somebody vouched for
 * ever reaches it (the server sends none).
 */

import { type CameraFacing, groupBySpot, type LatLng, viewWedgeRing } from '@skating/core';
import { metersPerPixel } from '@/lib/pointDraw';
import type { LakeCamView } from '../cams/useLakeCams';
import { MARK_FACE } from './showOnMap';

/** A camera that has a place on the map. */
export interface PlacedCam {
  id: string;
  name: string;
  pin: LatLng;
  facing: CameraFacing | null;
  off: boolean;
  /** Off only until its first picture can be dated: it's never called off. */
  added?: true;
}

/** One mark: a camera, or all those on its spot. */
export interface CamMarkModel extends LatLng {
  /** The first of them. */
  id: string;
  cams: readonly PlacedCam[];
  /** None of them is on. */
  off: boolean;
}

export function placedCams(cams: readonly LakeCamView[]): PlacedCam[] {
  return cams.flatMap(({ _id, name, pin, facing, shows }) =>
    pin === null
      ? []
      : [
          {
            id: _id,
            name,
            pin,
            facing,
            off: shows.as === 'off',
            ...(shows.as === 'off' && shows.newUntil !== undefined ? { added: true as const } : {}),
          },
        ],
  );
}

/** The zoom marks are grouped and wedges sized at: in steps, so a pinch doesn't redraw them each frame. */
const ZOOM_STEP = 0.25;
export const camZoom = (zoom: number): number => Math.round(zoom / ZOOM_STEP) * ZOOM_STEP;

/** Cameras whose marks would lie over each other share one: core's spot, or a mark's width if that's more. */
export function camMarks(cams: readonly PlacedCam[], zoom: number): CamMarkModel[] {
  const first = cams[0];
  if (first === undefined) return [];
  const face = 2 * MARK_FACE * metersPerPixel(first.pin.lat, zoom);
  const groups = face > 0 ? [groupBySpot(cams), groupBySpot(cams, face)] : [groupBySpot(cams)];
  // Whichever joins more: zoomed right in, a mark's width is less than one spot.
  const together = groups.reduce((a, b) => (b.length < a.length ? b : a));
  return together.map((group) => {
    const mean = (of: (pin: LatLng) => number) =>
      group.reduce((sum, { pin }) => sum + of(pin), 0) / group.length;
    return {
      id: (group[0] as PlacedCam).id,
      cams: group,
      lat: mean((p) => p.lat),
      lng: mean((p) => p.lng),
      off: group.every((cam) => cam.off),
    };
  });
}

/** How far a wedge reaches on screen, px, and the open camera's. Which way it looks, never how far. */
const WEDGE_PX = 46;
const OPEN_WEDGE_PX = WEDGE_PX * 1.45;

/** Each camera's wedge from its own mark, the open one's last and so on top. One that's off has none. */
export function camViewFeatures(
  marks: readonly CamMarkModel[],
  zoom: number,
  openId: string | null,
): GeoJSON.FeatureCollection {
  const features = marks.flatMap(({ lat, lng, cams }) =>
    cams.flatMap(({ id, facing, off }): GeoJSON.Feature[] => {
      if (facing === null || off) return [];
      const open = id === openId;
      const meters = (open ? OPEN_WEDGE_PX : WEDGE_PX) * metersPerPixel(lat, zoom);
      return [
        {
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [viewWedgeRing({ lat, lng }, facing, meters)] },
          properties: { id, open },
        },
      ];
    }),
  );
  const last = (f: GeoJSON.Feature) => (f.properties?.open ? 1 : 0);
  return { type: 'FeatureCollection', features: features.sort((a, b) => last(a) - last(b)) };
}

/** What a mark is called: its camera, or how many there are and their names. */
export function camMarkWords({ cams, off }: CamMarkModel): { title: string; body: string } {
  const [only] = cams;
  if (cams.length === 1 && only) {
    const state = only.added ? ' · New' : off ? ' · Off' : '';
    return { title: 'Lake cam', body: `${only.name}${state}` };
  }
  const allOff = off && !cams.some(({ added }) => added);
  const names = cams.map(({ name }) => name).join(', ');
  return { title: `${cams.length} lake cams`, body: `${names}${allOff ? ' · All off' : ''}` };
}
