import type { ConvexReactClient } from 'convex/react';

/**
 * The page's Convex clients, for what has to reach them from outside a component's reads: closing them as
 * somebody leaves (`lib/startAfresh`), and asking whether the page is really connected
 * (`lib/useConnection`). Held once mounted (`AppProviders`), so never on the server, which has one for
 * each request.
 *
 * One, and another for each crash that *Try again* was pressed after. Those before it stay until the page
 * goes, each with the sign-in it had. None is closed once it's empty: a report, a hazard or a face being
 * posted goes in several sends with an upload between them, which can take any time, and the next one on a
 * closed client would never be answered.
 */
const held = new Set<ConvexReactClient>();

export function holdClient(client: ConvexReactClient): void {
  held.add(client);
}

/** Every one, the oldest first. */
export const heldClients = (): ConvexReactClient[] => [...held];

/** The one the page is on. */
export const heldClient = (): ConvexReactClient | null => heldClients().at(-1) ?? null;

/** Whether the page has had its providers up before, and a crash took them down. */
export const providersWereUp = (): boolean => held.size > 0;

/** Test support: a page just loaded. */
export const forgetClientsForTests = (): void => held.clear();
