/**
 * **The watch makers' adapters** (B09 §3.2): the one place a maker's own sign-in, token trade and
 * let-go live. The provider-neutral half (`connections.ts`, `deliveries.ts`) reads this registry and
 * nothing maker-specific; an adapter's notification route, fetch and token refresh call
 * `receiveDelivery` and `providerLetGo` from its own files.
 *
 * **Empty until a maker's adapter is written** (B09-5): with no entry, a connect is answered "not
 * available", and nothing is ever sent to the maker. The tests register a fake one.
 *
 * An adapter never logs a token, a code, a coordinate, a time series or a device field; its errors
 * say which step failed and the HTTP status, nothing else.
 */

import type { WatchMakerId } from '@skating/core';

/** What a completed sign-in hands back: the person at the maker, and the tokens to keep. */
export interface ConnectedAccount {
  externalUserId: string;
  accessToken: string;
  refreshToken: string;
  tokenExpiresAt: number;
  scopes: string[];
  /** The account's own name at the maker, shown to its owner only. */
  externalDisplayName?: string;
}

/** A connection's credentials, as letting go at the maker needs them. */
export interface ConnectionTokens {
  externalUserId: string;
  accessToken?: string;
  refreshToken?: string;
}

export interface WatchAdapter {
  /** Whether the maker's sign-in takes a PKCE challenge (RFC 7636). */
  usesPkce: boolean;
  /** The address to send the person to, for a state the provider-neutral half minted and stored. */
  authorizeUrl(args: { state: string; redirectUri: string; codeChallenge?: string }): string;
  /** Trade the code for tokens and the person's id at the maker; a refusal is the reason's word. */
  completeConnect(args: {
    code: string;
    redirectUri: string;
    codeVerifier?: string;
  }): Promise<ConnectedAccount | { refused: 'declined' | 'failed' }>;
  /** Tell the maker we let go (a disconnect, an erasure). Best-effort: nothing it answers keeps a row. */
  letGo(tokens: ConnectionTokens): Promise<void>;
}

/** The registry. A maker with no entry can't be connected, and is never called. */
export const WATCH_ADAPTERS: Partial<Record<WatchMakerId, WatchAdapter>> = {};

export function watchAdapterFor(provider: WatchMakerId): WatchAdapter | null {
  return WATCH_ADAPTERS[provider] ?? null;
}

/**
 * The redirect a maker's sign-in returns to: the website's `/<maker>/callback` page, which completes
 * the connect as the signed-in person (`connections.complete`). Garmin's is the one registered with
 * Garmin, `https://skate.report/garmin/callback` on production.
 */
export function watchRedirectUri(provider: WatchMakerId): string {
  return `${(process.env.WEB_APP_URL ?? '').replace(/\/+$/, '')}/${provider}/callback`;
}
