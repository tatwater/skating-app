/**
 * **The watch makers' adapters** (B09 §3.2): the interface a maker's own directory implements, and
 * the registry, the one place the app names one. Everything a maker's servers need (its sign-in, its
 * token trades, its let-go, reading what it sends) lives in that directory (`garmin/`); the
 * provider-neutral half (`connections.ts`, `deliveries.ts`, `lib/watchNotifyRoute.ts`) reads this
 * registry and nothing maker-specific.
 *
 * **To add a maker**: its directory, its line in {@link WATCH_ADAPTERS}, and its entry in core's
 * `WATCH_MAKERS`. **To take one out**: the first two, reversed; with no entry it reads as not
 * available, and is never called.
 *
 * An adapter never logs a token, a code, a coordinate, a time series or a device field; its errors
 * say which step failed and the HTTP status, nothing else.
 */

import type { DeliveredActivity, WatchMakerId } from '@skating/core';
import { garminAdapter } from '../garmin';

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

/** A connection's new tokens, when its old ones were traded for them. */
export type FreshTokens = Pick<ConnectedAccount, 'accessToken' | 'refreshToken' | 'tokenExpiresAt'>;

/** One call from a maker's servers, read: what it delivers, and who has let go. */
export interface WatchNotice {
  /** How many entries it held of any kind, for the log: what Gli took of them may be fewer. */
  seen: number;
  /**
   * One reader for each activity, `null` for one there is nothing to keep from: run one at a time, so
   * a call's tracks are never all mapped at once, and in whatever order the route likes.
   */
  activities: readonly (() => DeliveredActivity | null)[];
  /** The maker's ids of people it says have let go: disconnected there, or stopped sharing. */
  letGo: readonly string[];
}

export interface WatchAdapter {
  /** Whether this deployment has the maker's credentials: without them it reads as not available. */
  configured(): boolean;
  /** Whether the maker's sign-in takes a PKCE challenge (RFC 7636). */
  usesPkce: boolean;
  /** The address to send the person to, for a state the provider-neutral half minted and stored. */
  authorizeUrl(args: { state: string; redirectUri: string; codeChallenge?: string }): string;
  /**
   * Trade the code for tokens and the person's id at the maker; a refusal is the reason's word, with
   * the tokens to `undo` when the maker had already connected them.
   */
  completeConnect(args: {
    code: string;
    redirectUri: string;
    codeVerifier?: string;
  }): Promise<ConnectedAccount | { refused: 'declined' | 'failed'; undo?: ConnectionTokens }>;
  /**
   * Tell the maker we let go (a disconnect, an erasure), once: `null` when there is no more to do, or
   * the tokens to try again with later, which may be newer than the ones given. Throws when the maker
   * refuses for good. Best-effort: nothing it answers keeps a row.
   */
  letGo(tokens: ConnectionTokens): Promise<ConnectionTokens | null>;
  /**
   * For a maker whose refresh tokens run out: how often a connection's tokens are traded for new
   * ones, so letting go at the maker still works for someone who hasn't skated since spring. `lost`
   * when the maker refuses the token itself; anything unclear throws, and is tried again.
   */
  keepFresh?: {
    everyMs: number;
    refresh(refreshToken: string): Promise<FreshTokens | 'lost'>;
  };
  /** For a maker whose servers call Gli's, at `/<maker>/notify/` (`lib/watchNotifyRoute`). */
  notices?: {
    /** The secret this deployment's address carries, or `null` while it has none. */
    secret(): string | null;
    /** Read one call; `null` for one that isn't meant for this app. Throws on a body it can't parse. */
    read(headers: Headers, body: string): WatchNotice | null;
    /**
     * Ask the maker about the person this token is for: they share their activities, they are
     * connected there but stopped, or the token no longer speaks for anyone.
     */
    sharing(accessToken: string): Promise<'shares' | 'stopped' | 'gone'>;
  };
}

/** The registry: one line a maker. */
export const WATCH_ADAPTERS: Partial<Record<WatchMakerId, WatchAdapter>> = {
  garmin: garminAdapter,
};

/** A maker's adapter, or `null` with none registered or no credentials for it on this deployment. */
export function watchAdapterFor(provider: WatchMakerId): WatchAdapter | null {
  const adapter = WATCH_ADAPTERS[provider];
  return adapter?.configured() ? adapter : null;
}

/**
 * The redirect a maker's sign-in returns to: the website's `/<maker>/callback` page, which completes
 * the connect as the signed-in person (`connections.complete`). Garmin's is the one registered with
 * Garmin, `https://skate.report/garmin/callback` on production.
 */
export function watchRedirectUri(provider: WatchMakerId): string {
  return `${(process.env.WEB_APP_URL ?? '').replace(/\/+$/, '')}/${provider}/callback`;
}
