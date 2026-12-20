import { clerkCodes, FAILURE_COPY } from '../auth/authFlow';
import { SOCIAL_PROVIDERS, type SocialProviderId } from '../auth/socialProviders';

/**
 * **Google and Apple, connected from Settings** (B07-9, D477): which providers this account can
 * sign in with, and the words for connecting and disconnecting one. Pure, so the rows, the email's
 * line and the way back from the provider all read the same answer.
 */

/** The slice of Clerk's `ExternalAccountResource` read here. */
export interface ExternalAccountLike {
  id: string;
  provider: string;
  emailAddress: string;
  verification?: { status?: string | null; error?: unknown } | null;
}

/** One provider's row: connected (with the address it uses) or not. */
export interface SignInLink {
  provider: SocialProviderId;
  name: string;
  connected: boolean;
  /** The verified link's id, when connected. */
  accountId: string | null;
  /** What the row shows for the provider's address: the address, or words for a hidden one. */
  address: string | null;
  /**
   * Whether *Disconnect* is offered. Not while the provider's address is the account's own email:
   * Clerk's docs don't say whether removing the link takes the address it brought, and the email
   * is what every account signs in with when all else is gone.
   */
  canDisconnect: boolean;
}

/** Apple's Private Email Relay: an address Apple made up, which is not worth showing. */
const APPLE_RELAY = /@privaterelay\.appleid\.com$/i;

export const HIDDEN_APPLE_ADDRESS = 'a hidden Apple address';

const sameAddress = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The account's verified link to a provider, if it has one. */
function verifiedLink(accounts: readonly ExternalAccountLike[], provider: SocialProviderId) {
  return accounts.find((a) => a.provider === provider && a.verification?.status === 'verified');
}

/**
 * Every provider on the cards, in their order, with whether this account is linked to it. Only a
 * verified link counts: a trip that was started and never finished leaves an unverified one
 * behind, and it can't be used to sign in.
 */
export function signInLinks(
  accounts: readonly ExternalAccountLike[] | undefined,
  primaryEmail: string | null,
): SignInLink[] {
  return SOCIAL_PROVIDERS.map((provider) => {
    const link = verifiedLink(accounts ?? [], provider.id);
    const address = link?.emailAddress || null;
    return {
      provider: provider.id,
      name: provider.name,
      connected: link !== undefined,
      accountId: link?.id ?? null,
      address: address && APPLE_RELAY.test(address) ? HIDDEN_APPLE_ADDRESS : address,
      canDisconnect:
        link !== undefined && !(address && primaryEmail && sameAddress(address, primaryEmail)),
    };
  });
}

/** The providers this account signs in with, by name: what the email's line under Account says. */
export function linkedSocialSignIns(
  accounts: readonly ExternalAccountLike[] | undefined,
): string[] {
  return signInLinks(accounts, null)
    .filter((link) => link.connected)
    .map((link) => link.name);
}

/** Where the provider sends the person back: this page, saying which provider it was. */
export const CONNECTING_PARAM = 'connecting';

export function connectReturnUrl(provider: SocialProviderId, origin: string): string {
  return `${origin}/settings/account?${CONNECTING_PARAM}=${provider}`;
}

/** The provider a returning page names, if it's one we offer. */
export function connectingFrom(search: string): SocialProviderId | null {
  const named = new URLSearchParams(search).get(CONNECTING_PARAM);
  return SOCIAL_PROVIDERS.find((p) => p.id === named)?.id ?? null;
}

/** The same search without the marker, so a reload or a shared link doesn't say it again. */
export function withoutConnecting(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(CONNECTING_PARAM);
  const rest = params.toString();
  return rest ? `?${rest}` : '';
}

/** How a trip to connect a provider ended, or why one couldn't start or a link couldn't go. */
export type LinkOutcome =
  | 'connected'
  | 'taken'
  | 'backed_out'
  | 'refused'
  | 'not_started'
  | 'rate_limited'
  | 'unreachable'
  | 'disconnect_failed';

/**
 * The codes that mean the provider account, or the address it carries, is already another Gli
 * account's. Said here and nowhere before a trip: the person has just signed in to that provider
 * account, so it tells them nothing about anyone else's. Which of these Clerk returns for a
 * connect isn't documented, so the list takes every code Clerk uses for one.
 */
const TAKEN: ReadonlySet<string> = new Set([
  'external_account_exists',
  'oauth_account_already_connected',
  'identification_exists',
  'form_identifier_exists',
]);

/** Refused or canceled at the provider's consent screen. */
const BACKED_OUT: ReadonlySet<string> = new Set(['oauth_access_denied']);

/**
 * What the page says once the provider sends the person back: read off the newest link Clerk now
 * holds for that provider. No link at all is a refusal: one is made before the trip starts.
 */
export function returnOutcome(
  accounts: readonly ExternalAccountLike[] | undefined,
  provider: SocialProviderId,
): LinkOutcome {
  const all = (accounts ?? []).filter((a) => a.provider === provider);
  if (all.some((a) => a.verification?.status === 'verified')) return 'connected';
  const codes = all.flatMap((a) => clerkCodes(a.verification?.error ?? null));
  if (codes.some((code) => TAKEN.has(code))) return 'taken';
  if (codes.some((code) => BACKED_OUT.has(code))) return 'backed_out';
  return 'refused';
}

/**
 * Why a call to Clerk itself failed (starting a trip, or removing a link): a thrown fetch with no
 * code is the network; Clerk's limit is its own line; any other code is `fallback`.
 */
export function callOutcome(error: unknown, fallback: LinkOutcome): LinkOutcome {
  const codes = clerkCodes(error);
  if (codes.length === 0) return 'unreachable';
  if (codes.includes('too_many_requests')) return 'rate_limited';
  if (codes.some((code) => TAKEN.has(code))) return 'taken';
  return fallback;
}

/** Every line this block can say, by outcome and provider. Never Clerk's text. */
export function linkWords(outcome: LinkOutcome, name: string): string {
  switch (outcome) {
    case 'connected':
      return `${name} is connected. Next time, Continue with ${name} signs you in.`;
    case 'taken':
      return `That ${name} account is already linked to another Gli account, so we didn’t connect it.`;
    case 'backed_out':
      return `${name} wasn’t connected, so nothing changed.`;
    case 'refused':
      return `${name} didn’t connect. Try again in a little while.`;
    case 'not_started':
      return `We couldn’t start connecting ${name}. Try again in a moment.`;
    case 'rate_limited':
      return FAILURE_COPY.rate_limited;
    case 'unreachable':
      return FAILURE_COPY.unreachable;
    case 'disconnect_failed':
      return `We couldn’t disconnect ${name}. Try again.`;
  }
}

/** The line after a link is removed. */
export function disconnectedWords(name: string): string {
  return `${name} is disconnected. You can still sign in with a code sent to your email.`;
}
