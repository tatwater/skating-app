import { useClerk } from '@clerk/tanstack-react-start';

/** The ways in a card can mark as the one this device used last. */
export type LastUsedWay = 'google' | 'apple' | 'passkey' | 'email_code' | 'phone_code';

/**
 * Clerk's strategy names for the ways in the cards offer, and nothing else. `passkey` is here though
 * the installed SDK's `LastAuthenticationStrategy` type leaves it out: it is Clerk's own passkey
 * strategy, and the type may simply lag the server. `email_address` (which the type lists, and which
 * names a password sign-in's identifier) is left out: no way in here is a password.
 */
const WAYS: Readonly<Record<string, LastUsedWay>> = {
  oauth_google: 'google',
  oauth_apple: 'apple',
  passkey: 'passkey',
  email_code: 'email_code',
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
