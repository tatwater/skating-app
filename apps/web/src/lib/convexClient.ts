import type { ConvexReactClient } from 'convex/react';

/**
 * The page's Convex clients, for what has to reach them from outside a component's reads: closing them as
 * somebody leaves (`lib/startAfresh`), and asking whether the page is really connected
 * (`lib/useConnection`). Held once mounted (`AppProviders`), so never on the server, which has one for
 * each request.
 *
 * One, and another for each crash that *Try again* was pressed after: those before it stay, each with the
 * sign-in it had, until what was waiting in them is sent or the page goes.
 */
const held = new Set<ConvexReactClient>();

export function holdClient(client: ConvexReactClient): void {
  held.add(client);
}

/** Every one, the oldest first. */
export const heldClients = (): ConvexReactClient[] => [...held];

/** The one the page is on. */
export const heldClient = (): ConvexReactClient | null => heldClients().at(-1) ?? null;

/** Test support: a page just loaded. */
export const forgetClientsForTests = (): void => held.clear();
