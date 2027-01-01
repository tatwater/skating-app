/**
 * Where a camera stands and which way it looks, each with who says so. The two are told apart because a
 * road camera's feed gives its position and never its direction.
 *
 * **Skaters never see a guess.** The launch data carries our best first guess at a camera's place, which
 * a person then checks; until then it is staff's alone ({@link shownPlacement}).
 */

import type { LatLng } from '../geometry';
import type { CameraFacing } from './view';

/** `published`: a feed gave it. `guess`: ours, not checked yet. `person`: somebody set or checked it. */
export const PLACED_FROM = ['published', 'guess', 'person'] as const;
export type PlacedFrom = (typeof PLACED_FROM)[number];

/** Who says so: for a person, who and when. `By` is how the caller names them. */
export type Placed<By extends string = string> =
  | { from: 'published' }
  | { from: 'guess' }
  | { from: 'person'; byUserId: By; at: number };

export type PlacedPin<By extends string = string> = { point: LatLng; placed: Placed<By> };
export type PlacedFacing<By extends string = string> = CameraFacing & { placed: Placed<By> };

export interface CameraPlacement<By extends string = string> {
  pin?: PlacedPin<By>;
  facing?: PlacedFacing<By>;
}

const vouched = (placed: Placed) => placed.from === 'published' || placed.from === 'person';

/**
 * What a skater may be shown: a mark only where the pin is vouched for, and a wedge only where the
 * direction is too. A direction alone has nowhere to be drawn from.
 */
export function shownPlacement(camera: CameraPlacement): {
  pin: LatLng | null;
  facing: CameraFacing | null;
} {
  const { pin, facing } = camera;
  if (pin === undefined || !vouched(pin.placed)) return { pin: null, facing: null };
  return {
    pin: pin.point,
    facing:
      facing !== undefined && vouched(facing.placed)
        ? { bearingDeg: facing.bearingDeg, widthDeg: facing.widthDeg }
        : null,
  };
}

/** Whether staff still have a guess to check here: the staff list's *not checked yet*. */
export const hasUncheckedPlacement = (camera: CameraPlacement): boolean =>
  camera.pin?.placed.from === 'guess' || camera.facing?.placed.from === 'guess';

/** A person's word outlasts any load, and a feed's outlasts a guess. */
function afterLoad<T extends { placed: Placed }>(
  held: T | undefined,
  loaded: T | undefined,
): T | undefined {
  if (held === undefined || loaded === undefined) return held ?? loaded;
  if (held.placed.from === 'person') return held;
  return held.placed.from === 'published' && loaded.placed.from === 'guess' ? held : loaded;
}

/**
 * A camera's placement after the launch data is loaded over it again. **A person's pin or direction is
 * never overwritten,** each by itself, and a load that leaves one out takes nothing away.
 */
export function placementAfterLoad<By extends string>(
  held: CameraPlacement<By>,
  loaded: CameraPlacement<By>,
): CameraPlacement<By> {
  const pin = afterLoad(held.pin, loaded.pin);
  const facing = afterLoad(held.facing, loaded.facing);
  return { ...(pin !== undefined ? { pin } : {}), ...(facing !== undefined ? { facing } : {}) };
}
