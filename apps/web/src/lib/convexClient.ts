import type { ConvexReactClient } from 'convex/react';

/**
 * The page's one Convex client, for what has to reach it from outside a component's reads: closing it as
 * somebody leaves (`lib/startAfresh`), and asking whether it's really connected (`lib/useConnection`).
 * Held once mounted (`AppProviders`), so never on the server, which has one for each request.
 */
let held: ConvexReactClient | null = null;

export function holdClient(client: ConvexReactClient): void {
  held = client;
}

export const heldClient = (): ConvexReactClient | null => held;
