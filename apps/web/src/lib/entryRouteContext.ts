import type { EntryRoute } from '@skating/core';
import { createContext, use } from 'react';

/**
 * Where the skater's way in stands, as the gate resolved it (`AuthGate`, core's
 * `resolveEntryRoute`), for the pages that draw differently by it: `/` is the map for someone
 * through and the public home for a visitor, and `/terms` is the Terms step on the way in and the
 * terms to read otherwise. The gate only renders a page once the answer has settled, so a page
 * never reads `loading` here unless it's drawn outside the gate (a story or a test).
 */
export const EntryRouteContext = createContext<EntryRoute>('loading');

export function useEntryRoute(): EntryRoute {
  return use(EntryRouteContext);
}
