/**
 * What is wrong with a picture camera after a look at it, for staff. Each is kept as a spell, so this
 * answers which are going on now. Nothing here reads a picture, and skaters are told none of it.
 */

import { cameraPace } from './pace';
import {
  CERTIFICATE_WARN_MS,
  DARK_AFTER_FAILURES,
  DARK_AFTER_MS,
  PICTURE_LAST_MS,
  SIZE_CHANGED_FOR_MS,
} from './settings';
import type { CameraTrouble, LookFailure } from './vocabulary';

/** A look at a picture camera, and what is known of it once that look is counted. */
export interface StillLook {
  now: number;
  /** Absent: it got a picture. */
  failure?: LookFailure;
  /** Looks in a row without one, this one too. */
  failuresInARow: number;
  /** When it last gave us a picture, if it ever has. */
  lastPictureAt?: number;
  /** When the picture last changed; before it ever has, when we first looked. */
  unchangedSince: number;
  usualIntervalMs?: number;
  /** Skaters are still told it's just been added (`newUntil`): a first night of one picture is no trouble. */
  isNew?: boolean;
  /** The picture's size isn't the last one's. */
  sizeChanged?: boolean;
  /** When the size last changed, if staff are still being told. */
  sizeChangedAt?: number;
  /** Its address sends us somewhere else for good. */
  moved?: boolean;
  certificateEndsAt?: number;
}

/**
 * Whether a failed look is worth one more try this turn: what may be a bad moment is. A server that told us
 * no, or sent us to prove we're a person, is left alone.
 */
export function worthARetry(failure: LookFailure, status?: number): boolean {
  if (failure === 'refused') return status === 408 || (status !== undefined && status >= 500);
  return ['no_answer', 'timed_out', 'not_a_picture', 'cut_off', 'tiny_file'].includes(failure);
}

/** Each trouble a look can settle: going on, or over. One it says nothing about is left out. */
export function stillTroubles(look: StillLook): Partial<Record<CameraTrouble, boolean>> {
  const {
    now,
    failure,
    usualIntervalMs: usual,
    unchangedSince,
    sizeChangedAt,
    lastPictureAt,
  } = look;
  const lapsing =
    look.certificateEndsAt !== undefined && look.certificateEndsAt - now < CERTIFICATE_WARN_MS;
  if (failure !== undefined) {
    return {
      dark:
        look.failuresInARow >= DARK_AFTER_FAILURES &&
        !(lastPictureAt !== undefined && now - lastPictureAt < DARK_AFTER_MS),
      ...(failure === 'certificate' || lapsing ? { certificate: true } : {}),
      ...(failure === 'tiny_file' ? { tiny_file: true } : {}),
    };
  }
  const pace = cameraPace(unchangedSince, usual, now);
  return {
    dark: false,
    tiny_file: false,
    // Until its pace is learned, by the time skaters are told it's the last picture.
    stuck:
      pace === 'unknown'
        ? look.isNew !== true && now - unchangedSince >= PICTURE_LAST_MS
        : pace === 'late',
    size_changed:
      look.sizeChanged === true ||
      (sizeChangedAt !== undefined && now - sizeChangedAt < SIZE_CHANGED_FOR_MS),
    address_moved: look.moved === true,
    certificate: lapsing,
  };
}
