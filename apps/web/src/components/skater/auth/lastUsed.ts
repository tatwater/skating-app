import { useClerk } from '@clerk/tanstack-react-start';
import { SOCIAL_PROVIDERS, type SocialProviderId } from './socialProviders';

/** The ways in a card can mark as the one this device used last. */
export type LastUsedWay = SocialProviderId | 'passkey' | 'email_code' | 'phone_code';

/**
 * Clerk's strategy names for the ways in the cards offer, and nothing else. Each social provider's
 * comes from the cards' one list (`SOCIAL_PROVIDERS`), so a provider added there is marked too.
 *
 * - `email_code` and `email_address` both mark the emailed code. The SDK's type has `password` as a
 *   value of its own, so `email_address` isn't a password's; and a password can never complete a
 *   sign-in here, so the email button is the only way in it can name.
 * - `passkey` is read though the installed SDK's `LastAuthenticationStrategy` type leaves it out: it
 *   is Clerk's own passkey strategy, and the type may simply lag the server.
 */
const WAYS: Readonly<Record<string, LastUsedWay>> = {
  ...Object.fromEntries(SOCIAL_PROVIDERS.map((provider) => [provider.strategy, provider.id])),
  passkey: 'passkey',
  email_code: 'email_code',
  email_address: 'email_code',
  phone_code: 'phone_code',
};

/** Clerk's value, read through the closed list: anything else (a strategy we don't offer, a value we don't know) marks nothing. */
export function lastUsedWay(strategy: unknown): LastUsedWay | null {
  return typeof strategy === 'string' && Object.hasOwn(WAYS, strategy)
    ? (WAYS[strategy] ?? null)
    : null;
}

/**
 * **Which way in this device used last** (D475), from Clerk's own record of it on the client
 * (`client.lastAuthenticationStrategy`): nothing of ours is stored. Nothing until Clerk has loaded,
 * so the server's render and the first one draw no mark.
 */
export function useLastUsedWay(): LastUsedWay | null {
  const clerk = useClerk();
  return clerk.loaded ? lastUsedWay(clerk.client?.lastAuthenticationStrategy) : null;
}
