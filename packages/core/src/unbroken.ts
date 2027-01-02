/** From a "not" or a "never" to the "safe" it's about, in one sentence and near it. */
const NOT_SAFE = /\b(?:not|never)\b[^.!?;]{1,40}?\bsafe\b/gi;

/**
 * These words, with every "not … safe" in them kept on one line wherever they're drawn: a line that ends with the
 * "not" leaves "ice is safe" alone on the next, and at a glance that's what it says (D3). The spaces in it are
 * no-break ones, which the web and the phone's own text both keep to. For where it's drawn, not for what's stored.
 */
export const unbroken = (text: string): string =>
  text.replace(NOT_SAFE, (said) => said.replace(/\s/g, '\u00A0'));
