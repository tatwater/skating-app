/**
 * *From Google Photos* (A10-8 §8.6): what the page does after each look at the pick. Pure, so the
 * loop's rule is tested rather than trusted.
 *
 * The page never judges by its window. Google's consent and picker pages can cut the window off from
 * the page that opened it (their cross-origin opener policy), and then `window.closed` reads `true`
 * while the person is still picking; ending on it would delete a live session under them. So the
 * pick ends only when the session does — picked, or gone — or when the person says *Cancel*.
 */

import type { api } from '@skating/convex/api';
import type { FunctionReturnType } from 'convex/server';

/** The server's own answer type, so a phase it adds cannot fall through here unnoticed. */
export type PickPhase = FunctionReturnType<typeof api.googlePhotos.status>;

export type PickStep =
  | { kind: 'wait'; ms: number }
  | { kind: 'add' }
  | { kind: 'end'; words: string };

/** What the page says when a pick ends with nothing added: timed out, or closed. */
export const PICK_ENDED_WORDS = {
  expired: 'That Google Photos pick timed out. Try again when you’re ready.',
  ended: 'Google Photos closed without adding anything.',
} as const;

export function nextPickStep(status: PickPhase): PickStep {
  if (status.phase === 'picked') return { kind: 'add' };
  if (status.phase === 'gone') {
    return { kind: 'end', words: PICK_ENDED_WORDS[status.why === 'expired' ? 'expired' : 'ended'] };
  }
  return { kind: 'wait', ms: status.pollIntervalMs };
}

/**
 * What the page says when Google handed back nothing it could bring over: videos only, say, which
 * can't come in yet. It names what can come in, not why these didn't (the page isn't told).
 */
export const NOTHING_PICKED_WORDS =
  'Nothing came over from Google Photos. Only photos can come in for now, not videos.';
