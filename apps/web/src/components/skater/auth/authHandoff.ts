import type { AuthFailure } from './authFlow';
import type { AuthCard } from './ssoPaths';

/**
 * A failure carried from the page that met it to the card that says it: the callback from Google
 * or Apple hands the card its word, and the card shows it on the line it would have used. One word
 * from the closed vocabulary, in memory only — never the URL, never storage — and the move between
 * the two pages is the router's, so it survives the trip. A reload forgets it, which costs a line,
 * never a wrong one.
 *
 * **Tied to its trip.** A word is for one card, and only for the moment after the trip: a card it
 * wasn't meant for never shows it, and neither does a card drawn later (a sign-out minutes after a
 * sign-in that went fine), because a word older than {@link HANDOFF_TTL_MS} is dropped as it's read.
 * The card that shows it forgets it once drawn.
 */
let handed: { failure: AuthFailure; card: AuthCard; at: number } | null = null;

/**
 * How long a handed word waits for its card. The router's move usually takes a frame, but the card's
 * route may still be loading its code on a slow network, so a minute, which still ends long before
 * a later visit to the card.
 */
export const HANDOFF_TTL_MS = 60_000;

export function handOffFailure(failure: AuthFailure, card: AuthCard, now = Date.now()): void {
  handed = { failure, card, at: now };
}

/**
 * The word waiting for `card`, without taking it: read in a `useState` initializer, which
 * StrictMode runs twice (and keeps the second), so the card clears it in an effect once it has
 * drawn ({@link clearHandedFailure}). A stale word is dropped here.
 */
export function peekHandedFailure(card: AuthCard, now = Date.now()): AuthFailure | null {
  if (handed === null) return null;
  if (now - handed.at > HANDOFF_TTL_MS || now < handed.at) {
    handed = null;
    return null;
  }
  return handed.card === card ? handed.failure : null;
}

export function clearHandedFailure(): void {
  handed = null;
}
