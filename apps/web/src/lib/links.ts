/**
 * Canonical links to the public legal / informational docs. Single-sourced so the About page (D43)
 * and the Terms step's agree line (D295) point at the same place.
 *
 * The privacy notice and the terms are the site's own pages (B07 §7.1): `/privacy` draws
 * `PRIVACY.md` itself and `/terms` core's terms, which `TERMS.md` is generated from, so neither can
 * drift from the file a record's hash pins. The licenses stay on GitHub, beside the code they
 * cover. The phone app's `src/lib/links.ts` still points every one at GitHub; it moves to the site
 * when the phone app ships, since `skate.report` serves these pages only from the cutover on.
 */
const REPO = 'https://github.com/tatwater/skating-app';
const doc = (file: string) => `${REPO}/blob/main/${file}`;

export const DOC_URLS = {
  license: doc('LICENSE'),
  licenseExceptions: doc('LICENSE-EXCEPTIONS.md'),
  privacy: '/privacy',
  terms: '/terms',
} as const;

/**
 * The support address, so anyone — signed in or not — has a way to reach a person. Today mail to it
 * is received and held by Resend, where the founder reads it; it files into the console's Support
 * lane, beside the app's own forms, only once email-in ships. Mirrors nothing on the phone yet; the
 * phone's copy, when it has one, is its own.
 */
export const SUPPORT_EMAIL = 'support@skate.report';
export const SUPPORT_MAILTO = `mailto:${SUPPORT_EMAIL}`;
