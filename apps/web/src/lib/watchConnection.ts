/**
 * **A watch maker's connection, as the web's screens read it** (B09 §8, §9): the client half of the
 * two switches. Nothing about a maker is shown to a person who isn't invited and isn't connected;
 * the server refuses them anyway (`connections.begin`, `.complete`), and this is what keeps the
 * screens from offering what it would refuse.
 *
 * - **`soon`**: not connected and not invited (or still loading, or signed out). Settings draws
 *   today's *Coming soon* row; *Which lake?*'s first card says it's coming soon too.
 * - **`ready`**: may connect now (invited, or the maker is open to everyone). Settings offers
 *   *Connect*, and so does *Which lake?*, where this deployment can start one (`available`).
 * - **`connected`**: the row offers *Disconnect*, and *Which lake?* leads with the watch's skates.
 *   A connection outlives a withdrawn invitation (the server never touches one), so connected is
 *   connected whatever the list says.
 *
 * Posting from a maker's skates is the server's call, at the link (its two flags, one for everyone
 * and one for invitees); a refusal comes back in `WATCH_WORDS.postingClosed`'s words, and the sheet
 * says it as a toast (`watchPostingClosedWords`).
 */

import { api } from '@skating/convex/api';
import { WATCH_MAKERS, WATCH_WORDS, type WatchMakerId } from '@skating/core';
import { useConvexAuth, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useLastAnswer } from './lastAnswer';

export type WatchConnectionStatus = NonNullable<FunctionReturnType<typeof api.connections.status>>;

export type WatchView =
  | { kind: 'soon' }
  | { kind: 'ready'; available: boolean }
  | { kind: 'connected'; since: number | null; accountName: string | null };

/** Which of the three a status is (`undefined` while loading, `null` signed out). */
export function watchView(status: WatchConnectionStatus | null | undefined): WatchView {
  if (status == null) return { kind: 'soon' };
  if (status.connected) {
    return { kind: 'connected', since: status.connectedAt, accountName: status.accountName };
  }
  // Refused for anything but not being invited (an account on its way out, a minor): the row stays
  // as it was, since a connect would only be refused.
  return status.refusal === null
    ? { kind: 'ready', available: status.available }
    : { kind: 'soon' };
}

/**
 * A maker's posting switch, said by the server (`WATCH_WORDS.postingClosed`), whole or prefixed with
 * a lake's name the way a two-lake Post says which leg: its words alone, or `null` for any other
 * refusal.
 */
export function watchPostingClosedWords(message: string): string | null {
  for (const maker of Object.values(WATCH_MAKERS)) {
    const words = WATCH_WORDS.postingClosed(maker.brand);
    if (message.endsWith(words)) return words;
  }
  return null;
}

/** The signed-in person's connection to one maker, for the screens. */
export function useWatchConnection(provider: WatchMakerId): {
  view: WatchView;
  status: WatchConnectionStatus | null | undefined;
  loading: boolean;
} {
  const { isAuthenticated } = useConvexAuth();
  const status = useLastAnswer(
    useQuery(api.connections.status, isAuthenticated ? { provider } : 'skip'),
  );
  return { view: watchView(status), status, loading: status === undefined };
}
