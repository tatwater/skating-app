/** Which cameras staff should look at first. Nothing here changes what a skater sees. */

import type { CameraPace } from './pace';
import type { CameraPlacement } from './placement';
import { DARK_FOR_STAFF_MS } from './settings';
import type { CameraTrouble } from './vocabulary';

/**
 * Whether a camera needs a person: a flag is open on it, its picture is late by its own clock, it may
 * be shown but nothing we can do will ever show it (`unchecked`: a stream with no words, an address we
 * may not fetch), or something is wrong with it. One that's only dark waits a week: most come back.
 */
export function needsALook(
  camera: {
    openFlags: number;
    pace: CameraPace;
    unchecked: boolean;
    troubles: readonly { trouble: CameraTrouble; startedAt: number }[];
  },
  now: number,
): boolean {
  return (
    camera.openFlags > 0 ||
    camera.pace === 'late' ||
    camera.unchecked ||
    camera.troubles.some((t) => t.trouble !== 'dark' || now - t.startedAt >= DARK_FOR_STAFF_MS)
  );
}

const CERTAINTY = { low: 0, unsaid: 1, medium: 2, high: 3 } as const;

/** How sure the shakiest guess in a placement is, lowest first; `null` with no guess left to check. */
export function shakiestGuess(camera: CameraPlacement): number | null {
  const guesses = [camera.pin, camera.direction, camera.width].flatMap((part) =>
    part?.placed.from === 'guess' ? [CERTAINTY[part.placed.confidence ?? 'unsaid']] : [],
  );
  return guesses.length > 0 ? Math.min(...guesses) : null;
}
