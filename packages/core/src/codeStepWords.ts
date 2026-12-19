/**
 * **What a code step says** (D475), for the web's cards and Settings and the phone's two code
 * screens: one set of words, true whether or not a code went out. With Clerk's Strict enumeration
 * protection on, an address or number with no account (or, signing up, one that already has an
 * account; or, in Settings, one already on another account) reaches the code step too, and nothing
 * is sent to it. So each says *if*, and a quieter line is the way out for a typo.
 *
 * Each sentence comes in parts around the address or number, so the web can set it in bold; the
 * whole sentence, for a screen that draws it plain, is `codeStepSentence`.
 */

/** Which code step: a card's emailed code, the sign-in card's texted one. */
export type CodeStep = 'sign-in' | 'sign-up' | 'sign-in-text';

/** The words before and after the address (or, for a text, the number's last four digits). */
export const CODE_STEP_WORDS: Readonly<Record<CodeStep, { before: string; after: string }>> = {
  'sign-in': { before: 'If', after: 'has a Gli account, a code is on its way.' },
  'sign-up': { before: 'If', after: 'is new to Gli, a code is on its way.' },
  'sign-in-text': {
    before: 'If the number ending in',
    after: 'is on a Gli account, we’ve texted it a code.',
  },
};

/** The sentence whole, for a screen that draws it plain. */
export function codeStepSentence(step: CodeStep, to: string): string {
  const { before, after } = CODE_STEP_WORDS[step];
  return `${before} ${to} ${after}`;
}

/** The quieter line beneath each: the way out when nothing comes. */
export const NOTHING_CAME: Readonly<Record<CodeStep, string>> = {
  'sign-in': 'Nothing after a minute? Check your spam and the spelling, or create an account.',
  'sign-up': 'Nothing after a minute? Check your spam. If you already have an account, sign in.',
  'sign-in-text':
    'Nothing after a minute? Sign in with your email, then add the number in Settings.',
};

/**
 * Settings' code steps (a new sign-in email, the group reply address, a phone number): Clerk sends
 * nothing to an address or number already on another account, and the step shows all the same.
 * `to` is the address, or "the number ending in 0123".
 */
export function settingsCodeOnItsWay(to: string): string {
  return `A code is on its way to ${to}, unless it’s already on another Gli account. It can take a minute.`;
}

/**
 * The shape of words that would tell someone whether an account exists or a code went out: the
 * tests hold every line a code step or its refusals can show to it, except the few listed by name
 * (a refusal only Clerk's Bulk level can bring about, or one said after a right code).
 */
export const ACCOUNT_CLAIM =
  /\b(no|a|another) Gli account|\bon a Gli account|newest (email|text)|\bwe sent\b|\bwe(’ve)? texted\b|\bemailed (you|to)\b|\balready (in use|registered|taken)\b|\bis taken\b|\bregistered\b|\bbelongs to\b/i;
