import type { ReactNode } from 'react';
import { AppleMark, GoogleMark } from '../settings/brandMarks';

/**
 * **The social sign-ins Gli offers**, one closed list: each its Clerk strategy, its mark and its
 * words. Both cards say "Continue with …", one verb for one road: either card goes through
 * `signIn.sso` and back through `/sso-callback`, and either may end in a sign-in or a new account.
 * Both providers' branding rules offer that wording (Google's "Continue with Google", Apple's
 * "Continue with Apple", the Apple logo in the button's ink). Dropping one is deleting its
 * entry; Microsoft is off in Clerk and has none.
 */
export const SOCIAL_PROVIDERS = [
  {
    id: 'google',
    strategy: 'oauth_google',
    name: 'Google',
    mark: <GoogleMark />,
    words: { 'sign-in': 'Continue with Google', 'sign-up': 'Continue with Google' },
  },
  {
    id: 'apple',
    strategy: 'oauth_apple',
    name: 'Apple',
    mark: <AppleMark />,
    words: { 'sign-in': 'Continue with Apple', 'sign-up': 'Continue with Apple' },
  },
] as const satisfies readonly {
  id: string;
  strategy: `oauth_${string}`;
  name: string;
  mark: ReactNode;
  words: Record<'sign-in' | 'sign-up', string>;
}[];

export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];
export type SocialProviderId = SocialProvider['id'];

/** The Clerk strategy for a provider. */
export function strategyOf(id: SocialProviderId): SocialProvider['strategy'] {
  return SOCIAL_PROVIDERS.find((provider) => provider.id === id)?.strategy ?? 'oauth_google';
}
