/**
 * **Usage analytics, asked for and never assumed** (B07-4, D468). A skater is asked once (and again when the words change), after
 * signing in, whether the website may record how it gets used; PostHog does nothing until they say
 * yes, and saying no costs them no feature. The answer lives on the profile (Convex), so it follows
 * the person to every browser they sign in on.
 *
 * The words are here, not in the web app, so a client that grows analytics later (the phone has none
 * today) asks the same question. Nothing here may say or imply the ice is safe (D3).
 */

/** The two answers. There is no third: an account never asked has no answer at all. */
export const ANALYTICS_ANSWERS = ['yes', 'no'] as const;
export type AnalyticsAnswer = (typeof ANALYTICS_ANSWERS)[number];

/**
 * **Which wording an answer was given to.** Bumped when the ask's words change what a person agrees
 * to (a new purpose, a new processor), never for a typo: an answer to an older version reads as not
 * yet given, so the person is asked again and analytics stays off until they answer.
 */
export const ANALYTICS_CONSENT_VERSION = '2026-12-17';

/**
 * Whether a client's `version` could name wording Gli has asked: a calendar date (`YYYY-MM-DD`), no
 * later than the current one. The server stores what a no answered, so it takes only this short,
 * fixed shape — never a client's arbitrary string.
 */
export function isAnalyticsConsentVersion(version: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(version) && version <= ANALYTICS_CONSENT_VERSION;
}

/** A profile's stored answer: what, when, and to which wording. */
export interface AnalyticsConsent {
  answer: AnalyticsAnswer;
  at: number;
  version: string;
}

/**
 * Whether usage analytics may run for this account now: a yes, to the current wording, from an
 * account that isn't on its way out. Anything else — no answer, a no, a yes to older words, a
 * deletion pending — is off.
 */
export function analyticsAllowed(
  profile: { analyticsConsent?: AnalyticsConsent; deletionRequestedAt?: number } | null | undefined,
): boolean {
  const consent = profile?.analyticsConsent;
  return (
    consent?.answer === 'yes' &&
    consent.version === ANALYTICS_CONSENT_VERSION &&
    profile?.deletionRequestedAt === undefined
  );
}

/** Whether this account still owes an answer to the current wording (and so is asked). */
export function analyticsAnswerDue(
  profile: { analyticsConsent?: AnalyticsConsent } | null | undefined,
): boolean {
  return profile?.analyticsConsent?.version !== ANALYTICS_CONSENT_VERSION;
}

/** The ask and the Settings switch, in one place. */
export const ANALYTICS_CONSENT_COPY = {
  kicker: 'Analytics',
  heading: 'Can we count how you use Gli?',
  lede: 'If you say yes, the website keeps a tally of which pages you open and what you tap, so we can see what’s confusing or broken. It’s tied to an ID for your account, never your name or email, and never what you write. We use a service called PostHog for this, which stores it in the US.',
  either:
    'Everything in Gli works the same either way, and you can change your mind any time in Settings.',
  /** The in-app card's shorter body, for accounts that were never asked. */
  cardBody:
    'If you say yes, the website keeps a tally of which pages you open and what you tap, tied to an ID for your account, never your name. Everything works the same either way.',
  yes: 'Yes, that’s fine',
  no: 'No thanks',
  privacyLink: 'How we handle your data',
  /** The in-app card's quiet close, for screen readers: it answers nothing, for this visit. */
  later: 'Not now',
  /** Settings › Data and account. */
  settingsTitle: 'Usage analytics',
  settingsLabel: 'Share usage analytics',
  settingsExplainer:
    'Lets the website count which pages you open and what you tap, tied to an ID for your account, never your name, email or what you write. Turning it off stops it straight away and clears what it kept in this browser. Every feature works either way.',
  /** A save the server didn't take (a toast). */
  notSaved: 'Your answer wasn’t saved. Try again in a moment.',
} as const;
