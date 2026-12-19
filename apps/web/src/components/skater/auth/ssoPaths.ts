/**
 * Where Clerk sends someone back from Google or Apple: the callback page while the attempt still needs this
 * site (`HandleSSOCallback`: a new account, a challenge, a refusal), and home once Clerk finished it
 * on its own. Home, not the page they came from: `AuthGate` takes a signed-in person on from there,
 * to the page they were going to or to the way in.
 */
export const SSO_CALLBACK_PATH = '/sso-callback';
export const SSO_COMPLETE_PATH = '/';
