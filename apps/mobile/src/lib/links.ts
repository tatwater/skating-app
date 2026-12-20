/**
 * Canonical links to the repo's public legal / informational docs. Single-sourced so the
 * About screen (D43) and the signup acknowledgment (D45) point at the same place — the
 * assumption-of-risk consent must link to the privacy notice + interim terms.
 */
const REPO = 'https://github.com/tatwater/skating-app';
const doc = (file: string) => `${REPO}/blob/main/${file}`;

/** The support address, where a person asks for what the app doesn't do (a name change, D476). */
export const SUPPORT_EMAIL = 'support@skate.report';

export const DOC_URLS = {
  license: doc('LICENSE'),
  licenseExceptions: doc('LICENSE-EXCEPTIONS.md'),
  privacy: doc('PRIVACY.md'),
  terms: doc('TERMS.md'),
} as const;
