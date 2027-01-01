/**
 * Where a camera stands, which way it looks and how wide it sees, **each with who says so** (D739). A
 * feed can publish one and not the others.
 *
 * **Skaters never see a guess.** The launch data carries our best first guess at each, which a person
 * then checks; until then it is staff's alone ({@link shownPlacement}).
 */

import type { LatLng } from '../geometry';
import type { CameraFacing } from './view';

/** `published`: its source gave it. `guess`: ours, unchecked. `person`: somebody set or checked it. */
export const PLACED_FROM = ['published', 'guess', 'person'] as const;
export type PlacedFrom = (typeof PLACED_FROM)[number];

export const GUESS_CONFIDENCES = ['high', 'medium', 'low'] as const;
export type GuessConfidence = (typeof GUESS_CONFIDENCES)[number];

/** Who says so, and what staff need to judge it. `By` is how the caller names a person. */
export type Placed<By extends string = string> =
  | { from: 'published'; publisher?: string; checkedAt?: number; note?: string }
  | { from: 'guess'; confidence?: GuessConfidence; note?: string }
  | { from: 'person'; byUserId: By; at: number };

export interface CameraPlacement<By extends string = string> {
  pin?: { point: LatLng; placed: Placed<By> };
  direction?: { bearingDeg: number; placed: Placed<By> };
  width?: { widthDeg: number; placed: Placed<By> };
  /** At somebody's home, or it may be: never a mark, whoever placed it. */
  privateHome?: boolean;
}

const vouched = (part: { placed: Placed } | undefined) =>
  part !== undefined && (part.placed.from === 'published' || part.placed.from === 'person');

/**
 * What a skater may be shown: a mark only where the pin is vouched for and isn't at somebody's home,
 * and a wedge only where the direction **and** the width are vouched for too.
 */
export function shownPlacement(camera: CameraPlacement): {
  pin: LatLng | null;
  facing: CameraFacing | null;
} {
  const { pin, direction, width } = camera;
  if (camera.privateHome === true || pin === undefined || !vouched(pin)) {
    return { pin: null, facing: null };
  }
  const wedge =
    direction !== undefined && vouched(direction) && width !== undefined && vouched(width);
  return {
    pin: pin.point,
    facing: wedge ? { bearingDeg: direction.bearingDeg, widthDeg: width.widthDeg } : null,
  };
}

/** Whether staff still have a guess to check here: the staff list's *not checked yet*. */
export const hasUncheckedPlacement = (camera: CameraPlacement): boolean =>
  [camera.pin, camera.direction, camera.width].some((part) => part?.placed.from === 'guess');
