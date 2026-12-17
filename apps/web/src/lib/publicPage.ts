import type { EntryRoute } from '@skating/core';

/**
 * What a public page's header offers, from where the way in stands: the way in for a visitor, the
 * map for anyone signed in (a step of the way in included: the gate takes them on from there), and
 * nothing yet while the session loads (`PublicFrame`).
 */
export function signedInFor(route: EntryRoute): boolean | undefined {
  if (route === 'loading') return undefined;
  return route !== 'auth';
}
