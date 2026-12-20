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
  /** The identification Clerk made for the link; an email address's `linkedTo` names it. */
  identificationId?: string;
  provider: string;
  emailAddress: string;
  verification?: {
    status?: string | null;
    error?: unknown;
    /** When Clerk stops waiting for the provider: a trip still under way has one ahead of it. */
    expireAt?: Date | number | null;
  } | null;
}

/** The slice of Clerk's primary `EmailAddressResource` read here. */
export interface PrimaryEmailLike {
  id: string;
  emailAddress: string;
  /** The links this address belongs to: Clerk won't remove the address while one stands. */
  linkedTo?: readonly { id: string; type?: string }[];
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
   * Whether *Disconnect* is offered. Not for the link the account's email belongs to: Clerk ties the
   * address to it (`linkedTo`), and the email is what every account signs in with when all else is
   * gone. And never without an email at all: then a link may be the last way in.
   */
  canDisconnect: boolean;
  /** Whether the link stays because the account's email belongs to it: the row says so. */
  keptForEmail: boolean;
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
 * Whether the account's email belongs to this link: Clerk says so (`linkedTo` names the link or its
 * identification, or the link's identification is the address). The addresses matching, ignoring
 * case, keeps it too, as a fallback: keeping a link is the safe side of a doubt.
 */
export function holdsTheEmail(
  link: ExternalAccountLike,
  primary: PrimaryEmailLike | null,
): boolean {
  if (primary === null) return false;
  const ids = new Set([link.id, link.identificationId].filter(Boolean));
  if (primary.linkedTo?.some((l) => ids.has(l.id))) return true;
  if (link.identificationId !== undefined && link.identificationId === primary.id) return true;
  return Boolean(link.emailAddress) && sameAddress(link.emailAddress, primary.emailAddress);
}

/**
 * Every provider on the cards, in their order, with whether this account is linked to it. Only a
 * verified link counts: a trip that was started and never finished leaves an unverified one
 * behind, and it can't be used to sign in.
 */
export function signInLinks(
  accounts: readonly ExternalAccountLike[] | undefined,
  primary: PrimaryEmailLike | null,
): SignInLink[] {
  return SOCIAL_PROVIDERS.map((provider) => {
    const link = verifiedLink(accounts ?? [], provider.id);
    const address = link?.emailAddress || null;
    const keptForEmail = link !== undefined && primary !== null && holdsTheEmail(link, primary);
    return {
      provider: provider.id,
      name: provider.name,
      connected: link !== undefined,
      accountId: link?.id ?? null,
      address: address && APPLE_RELAY.test(address) ? HIDDEN_APPLE_ADDRESS : address,
      // The email is the way in that always stays; without one, no link is offered for removal.
      canDisconnect: link !== undefined && primary !== null && !keptForEmail,
      keptForEmail,
    };
  });
}

/** Slack for this browser's clock against Clerk's, before an unverified link counts as expired. */
export const LEFTOVER_CLOCK_SLACK_MS = 60_000;

/**
 * A link an earlier trip left unfinished, which the next press clears. `failed` and `expired` say
 * so outright. An `unverified` link may still be a trip under way in another tab, its consent page
 * open, so it is cleared only when it is this tab's own earlier trip (`ownLinkId`, from the tab's
 * trip marker) or Clerk's `expireAt` for it has passed (with a minute's slack for the clock). An
 * unverified link with no `expireAt` is left: one left behind can't sign anyone in, and a live one
 * removed would cancel that tab's connect. A link with no verification at all is left alone, as is
 * any status Clerk may add later.
 */
export function isClearableLeftover(
  account: Pick<ExternalAccountLike, 'id' | 'verification'>,
  ownLinkId: string | null,
  now: number,
): boolean {
  const status = account.verification?.status;
  if (status === 'failed' || status === 'expired') return true;
  if (status !== 'unverified') return false;
  if (ownLinkId !== null && account.id === ownLinkId) return true;
  const expireAt = account.verification?.expireAt;
  const at = expireAt instanceof Date ? expireAt.getTime() : expireAt;
  return typeof at === 'number' && Number.isFinite(at) && at + LEFTOVER_CLOCK_SLACK_MS <= now;
}

/** The providers this account signs in with, by name: what the email's line under Account says. */
export function linkedSocialSignIns(links: readonly SignInLink[]): string[] {
  return links.filter((link) => link.connected).map((link) => link.name);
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

/**
 * **This tab's trip**, kept in `sessionStorage` from the press to the way back: which provider and
 * which link it made. The way back reads that link alone, so an older trip's failed link can't
 * speak for this one, and a `?connecting=` with no trip behind it (typed, bookmarked, from history)
 * says nothing.
 */
export interface ConnectTrip {
  provider: SocialProviderId;
  linkId: string;
  at: number;
}

const TRIP_KEY = 'gli.connectTrip';

/** How long a trip waits for its way back: past this it is a leftover, never an answer. */
export const TRIP_TTL_MS = 15 * 60_000;

/** The storage a trip goes in, or `null` where there is none (blocked, private mode). */
function tripStore(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function writeTrip(trip: ConnectTrip, store = tripStore()): void {
  try {
    store?.setItem(TRIP_KEY, JSON.stringify(trip));
  } catch {
    // No storage: the way back says nothing, which is the safe side.
  }
}

/**
 * The link this tab's trip to `provider` made, whatever its age, left in place: the sweep before a
 * new press clears this tab's own abandoned link, never another tab's. `null` if there's none.
 */
export function ownTripLinkId(provider: SocialProviderId, store = tripStore()): string | null {
  try {
    const raw = store?.getItem(TRIP_KEY) ?? null;
    if (raw === null) return null;
    const trip = JSON.parse(raw) as Partial<ConnectTrip>;
    return trip.provider === provider && typeof trip.linkId === 'string' && trip.linkId
      ? trip.linkId
      : null;
  } catch {
    return null;
  }
}

/** The trip for `provider`, taken (it is cleared whatever it holds); `null` if none fits. */
export function takeTrip(
  provider: SocialProviderId,
  now = Date.now(),
  store = tripStore(),
): ConnectTrip | null {
  let raw: string | null = null;
  try {
    raw = store?.getItem(TRIP_KEY) ?? null;
    store?.removeItem(TRIP_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const trip = JSON.parse(raw) as Partial<ConnectTrip>;
    if (trip.provider !== provider || typeof trip.linkId !== 'string' || !trip.linkId) return null;
    if (typeof trip.at !== 'number' || now < trip.at || now - trip.at > TRIP_TTL_MS) return null;
    return { provider, linkId: trip.linkId, at: trip.at };
  } catch {
    return null;
  }
}

/** How a trip to connect a provider ended, or why one couldn't start or a link couldn't go. */
export type LinkOutcome =
  | 'connected'
  | 'taken'
  | 'email_taken'
  | 'backed_out'
  | 'refused'
  | 'not_started'
  | 'rate_limited'
  | 'unreachable'
  | 'disconnect_failed';

/**
 * The provider account is already another Gli account's link. Said only on the way back: the person
 * has just signed in to that provider account, so it tells them nothing about anyone else's. Which
 * code Clerk returns isn't documented, so this takes both it uses for one.
 */
const TAKEN: ReadonlySet<string> = new Set([
  'external_account_exists',
  'oauth_account_already_connected',
]);

/**
 * The provider account's address is another Gli account's own: a different fact from `TAKEN`, and
 * also said only on the way back, where the provider has vouched for the address.
 */
const EMAIL_TAKEN: ReadonlySet<string> = new Set([
  'identification_exists',
  'form_identifier_exists',
]);

/** Refused or canceled at the provider's consent screen. */
const BACKED_OUT: ReadonlySet<string> = new Set(['oauth_access_denied']);

/** What the page says once the provider sends the person back: read off this trip's link alone. */
export function returnOutcome(
  accounts: readonly ExternalAccountLike[] | undefined,
  linkId: string,
): LinkOutcome {
  const link = (accounts ?? []).find((a) => a.id === linkId);
  if (link === undefined) return 'refused';
  if (link.verification?.status === 'verified') return 'connected';
  const codes = clerkCodes(link.verification?.error ?? null);
  if (codes.some((code) => TAKEN.has(code))) return 'taken';
  if (codes.some((code) => EMAIL_TAKEN.has(code))) return 'email_taken';
  if (codes.some((code) => BACKED_OUT.has(code))) return 'backed_out';
  return 'refused';
}

/**
 * Why a call to Clerk itself failed (starting a trip, or removing a link): a thrown fetch with no
 * code is the network; Clerk's limit is its own line; any other code is `fallback`. Never "taken":
 * nothing here has been proved to be the person's.
 */
export function callOutcome(error: unknown, fallback: LinkOutcome): LinkOutcome {
  const codes = clerkCodes(error);
  if (codes.length === 0) return 'unreachable';
  if (codes.includes('too_many_requests')) return 'rate_limited';
  return fallback;
}

/** Every line this block can say, by outcome and provider. Never Clerk's text. */
export function linkWords(outcome: LinkOutcome, name: string): string {
  switch (outcome) {
    case 'connected':
      return `${name} is connected. Next time, Continue with ${name} signs you in.`;
    case 'taken':
      return `That ${name} account is already linked to another Gli account, so we didn’t connect it.`;
    case 'email_taken':
      return `That ${name} account’s email is already on another Gli account, so we didn’t connect it.`;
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

/**
 * Why a link stays: the account's email is that provider account's. The row says it, and so does the
 * toast when a press finds it so (another tab changed the email since the row was drawn).
 */
export function keptForEmailWords(name: string): string {
  return `Your Gli email is this ${name} account’s, so it stays connected. Change your email to disconnect it.`;
}

/** Why a link stays on an account with no email: it may be the last way in. Said only by a press. */
export function noEmailKeptWords(name: string): string {
  return `Your account has no email to sign in with, so ${name} stays connected.`;
}

/** The line after a link is removed. */
export function disconnectedWords(name: string): string {
  return `${name} is disconnected. You can still sign in with a code sent to your email.`;
}
