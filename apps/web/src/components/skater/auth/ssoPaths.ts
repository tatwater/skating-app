/** The two cards a trip to Google or Apple can start from, and come back to. */
export type AuthCard = 'sign-in' | 'sign-up';

/** A card's page. */
export function cardPath(card: AuthCard): '/sign-in' | '/sign-up' {
  return card === 'sign-up' ? '/sign-up' : '/sign-in';
}

/**
 * Where Clerk sends someone back from Google or Apple: the callback page while the attempt still
 * needs this site (`HandleSSOCallback`: a new account, a challenge, a refusal), and home once Clerk
 * finished it on its own. Home, not the page they came from: `AuthGate` takes a signed-in person on
 * from there, to the page they were going to or to the way in.
 */
export const SSO_CALLBACK_PATH = '/sso-callback';
export const SSO_COMPLETE_PATH = '/';

/**
 * The callback page for a trip that started on `from`: the sign-up card's says so, so a trip that
 * fails comes back to the card it started from. Only which card, never anything about the person.
 */
export function ssoCallbackUrl(from: AuthCard): string {
  return from === 'sign-up' ? `${SSO_CALLBACK_PATH}?from=sign-up` : SSO_CALLBACK_PATH;
}

/** The card a callback URL's search names; the sign-in card for anything else. */
export function cardFromSearch(from: unknown): AuthCard {
  return from === 'sign-up' ? 'sign-up' : 'sign-in';
}
