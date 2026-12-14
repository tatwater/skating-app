/**
 * Canonical links to the repo's public legal / informational docs. Single-sourced so the
 * About page (D43) and the signup acknowledgment (D45) point at the same place — the
 * assumption-of-risk consent must link to the privacy notice + interim terms. Mirrors the
 * mobile app's `src/lib/links.ts` (each surface owns its own copy of presentational bits).
 */
const REPO = 'https://github.com/tatwater/skating-app';
const doc = (file: string) => `${REPO}/blob/main/${file}`;

export const DOC_URLS = {
  license: doc('LICENSE'),
  licenseExceptions: doc('LICENSE-EXCEPTIONS.md'),
  privacy: doc('PRIVACY.md'),
  terms: doc('TERMS.md'),
} as const;

/**
 * The support address, so anyone — signed in or not — has a way to reach a person. Today mail to it
 * is received and held by Resend, where the founder reads it; it files into the console's Support
 * lane, beside the app's own forms, only once email-in ships. Mirrors nothing on the phone yet; the
 * phone's copy, when it has one, is its own.
 */
export const SUPPORT_EMAIL = 'support@skate.report';
export const SUPPORT_MAILTO = `mailto:${SUPPORT_EMAIL}`;
