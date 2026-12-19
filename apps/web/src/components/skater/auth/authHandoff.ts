import type { AuthFailure } from './authFlow';

/**
 * A failure carried from the page that met it to the card that says it: the Google callback hands
 * the sign-in or sign-up card its word, and the card shows it on the line it would have used. One
 * word from the closed vocabulary, in memory only — never the URL, never storage — and the move
 * between the two pages is the router's, so it survives the trip. A reload forgets it, which costs
 * a line, never a wrong one.
 */
let handed: AuthFailure | null = null;

export function handOffFailure(failure: AuthFailure): void {
  handed = failure;
}

/**
 * The word waiting, without taking it: read in a `useState` initializer, which StrictMode runs
 * twice, so the card clears it in an effect once it has drawn ({@link clearHandedFailure}).
 */
export function peekHandedFailure(): AuthFailure | null {
  return handed;
}

export function clearHandedFailure(): void {
  handed = null;
}
