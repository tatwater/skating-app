/**
 * What the email → code flow knows about a failure: a word from a closed vocabulary, never Clerk's
 * text. Clerk API errors now pass through our code (B03 §4.3), and their messages are Clerk's prose
 * about someone's address. Reading only the machine `code` means an email or a code value has no way
 * to reach the screen, a log line, or an event by accident; `authSentry.test.tsx` proves the wire.
 *
 * **Nothing here says whether an account exists**, except the three words Clerk's Bulk protection
 * level can return (`unknown_email`, `unknown_phone`, `email_taken`). With Strict enumeration
 * protection on (D475), Clerk never refuses an address or a number for having, or not having, an
 * account: the code step shows either way and the code steps' words are true either way. Those three
 * are then not expected under Strict, and are kept for Bulk; the by-hand walk in B07 §8.1 is what
 * checks the instance answers as the docs say.
 */

export type AuthFailure =
  | 'invalid_email'
  /** No account has that address. Not expected under Strict (D475); kept for Bulk. */
  | 'unknown_email'
  /** A number Clerk won't take as one (the card's own check passed it). */
  | 'invalid_phone'
  /**
   * No account has that number as a way in: it is added in Settings, once signed in by email. Not
   * expected under Strict (D475); kept for Bulk.
   */
  | 'unknown_phone'
  /** An account already has that address. Not expected under Strict (D475); kept for Bulk. */
  | 'email_taken'
  /**
   * The code was right, but no account has the address or number it went to: Clerk banked a
   * sign-up transfer (`firstFactorVerification` is `transferable`), which the cards never ask for
   * (`signUpIfMissing` is unused) and never take. Said only after the code proved the address or
   * number is theirs, so it tells nothing to someone who only typed it.
   */
  | 'not_on_account'
  | 'wrong_code'
  | 'expired_code'
  | 'too_many_tries'
  | 'rate_limited'
  | 'captcha'
  /**
   * The instance isn't taking new accounts: its sign-up mode is Restricted or Waitlist. A refusal of
   * the whole sign-up, not of the address typed, so it is said on its own line.
   */
  | 'sign_ups_closed'
  /** Clerk accepted the step but won't finish: a required field, a session task, a second factor. */
  | 'incomplete'
  /** The headless test path's sign-in token didn't work. */
  | 'ticket'
  /**
   * The trip to Google or Apple ended without a sign-in: the person backed out there, the provider said no, or
   * Clerk refused what came back. Which of those it was isn't ours to tell apart, so one line says
   * it didn't finish and offers the two ways on.
   */
  | 'sso_failed'
  /** The browser handed over a passkey and Clerk didn't take it. Dismissing the sheet isn't this. */
  | 'passkey_failed'
  | 'unreachable';

export type AuthOutcome = { ok: true } | { ok: false; failure: AuthFailure };

export const OK: AuthOutcome = { ok: true };
export const failed = (failure: AuthFailure): AuthOutcome => ({ ok: false, failure });

/** Clerk's error codes, as far as this flow can say something more useful than "try again". */
const CLERK_CODES: Readonly<Record<string, AuthFailure>> = {
  form_identifier_not_found: 'unknown_email',
  form_identifier_exists: 'email_taken',
  form_param_format_invalid: 'invalid_email',
  form_param_nil: 'invalid_email',
  form_code_incorrect: 'wrong_code',
  verification_expired: 'expired_code',
  verification_failed: 'too_many_tries',
  // A code asked for while Clerk wasn't sending (its send limit; seen on dev 2026-12-19, after
  // `too_many_requests`): no code went out, so it is the wrong-code line, which is true either way.
  verification_not_sent: 'wrong_code',
  too_many_requests: 'rate_limited',
  captcha_invalid: 'captcha',
  captcha_missing_token: 'captcha',
  captcha_unavailable: 'captcha',
  // Clerk's sign-up protection ("challenge suspicious sign-ups"): a challenge that wasn't passed,
  // or a device or action it blocked. To the person it is the same question as the captcha's.
  protect_check_required: 'captcha',
  protect_check_timed_out: 'captcha',
  protect_check_unsupported_environment: 'captcha',
  device_blocked: 'captcha',
  action_blocked: 'captcha',
  signup_rate_limit_exceeded: 'rate_limited',
  // Sign-up mode Restricted (seen on dev 2026-12-19: HTTP 403) and Waitlist. Clerk's own SDK treats
  // the two alike. `not_allowed_access` is left out: a blocked address or domain gets it too, and
  // "not taking new accounts" would be untrue for one.
  sign_up_mode_restricted: 'sign_ups_closed',
  sign_up_restricted_waitlist: 'sign_ups_closed',
  // A retry after a dead end says "already verified"; the real cause is whatever blocked it.
  verification_already_verified: 'incomplete',
};

/** The code off whatever shape arrived: an API response error's first entry, or the error's own. */
function clerkCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { errors, code } = error as { errors?: unknown; code?: unknown };
  const first: unknown = Array.isArray(errors) ? errors[0] : undefined;
  const nested =
    typeof first === 'object' && first !== null ? (first as { code?: unknown }).code : undefined;
  if (typeof nested === 'string') return nested;
  return typeof code === 'string' ? code : undefined;
}

/** Anything unrecognized, a network failure included, is `unreachable`: the honest generic. */
export function classifyClerkError(error: unknown): AuthFailure {
  const code = clerkCode(error);
  return (
    (code !== undefined && Object.hasOwn(CLERK_CODES, code) && CLERK_CODES[code]) || 'unreachable'
  );
}

/** Every failure's words. Constants, so nothing typed or returned can appear in them. */
export const FAILURE_COPY: Readonly<Record<AuthFailure, string>> = {
  invalid_email: 'Enter a full email address, like you@example.com.',
  unknown_email: 'There’s no Gli account for that email. Check the spelling, or create an account.',
  invalid_phone: 'Enter a US or Canadian number, like (612) 555-0123.',
  unknown_phone:
    'No Gli account has that number. Sign in with your email, then add the number in Settings.',
  email_taken: 'There’s already a Gli account for that email. Sign in instead.',
  not_on_account:
    'That code is right, but the email isn’t on a Gli account. Create an account instead.',
  // Worded for a code that may never have been sent (Strict, an address with no account).
  wrong_code: 'That code doesn’t match. Check it and try again, or send a new code.',
  expired_code: 'That code has expired. Send a new code.',
  too_many_tries: 'Too many tries with that code. Send a new code.',
  // Clerk's send limit outlasts a minute (still refusing after three, on dev 2026-12-19).
  rate_limited: 'Too many tries. Wait a few minutes, then try again.',
  captcha: 'We couldn’t confirm you’re a person. Reload this page and try again.',
  sign_ups_closed: 'Gli isn’t taking new accounts yet. If you already have one, sign in instead.',
  incomplete: 'We couldn’t finish setting up your sign-in. Try again in a little while.',
  ticket: 'That sign-in link didn’t work. Enter your email to get a code.',
  sso_failed: 'That sign-in didn’t finish. Try again, or use your email instead.',
  passkey_failed: 'That passkey sign-in didn’t go through. Try again, or use your email.',
  unreachable: 'Couldn’t reach Gli. Check your connection and try again.',
};

const EMAIL_FIELD: ReadonlySet<AuthFailure> = new Set([
  'invalid_email',
  'unknown_email',
  'email_taken',
  'invalid_phone',
  'unknown_phone',
]);

/** Where a code goes: the email path, or a text to a number added in Settings. */
export type CodeChannel = 'email' | 'phone';

/** Where a texted code's words differ from an emailed one's. */
const PHONE_COPY: Partial<Record<AuthFailure, string>> = {
  not_on_account:
    'That code is right, but the number isn’t on a Gli account. Sign in with your email, then add it in Settings.',
};

/** A failure's words for the channel its code went by. */
export function failureWords(failure: AuthFailure, channel: CodeChannel = 'email'): string {
  return (channel === 'phone' && PHONE_COPY[failure]) || FAILURE_COPY[failure];
}

/**
 * A refusal of a phone number, in a number's words: the email path's "no account for that email"
 * and "enter a full email address" become their phone counterparts.
 */
export function classifyPhoneError(error: unknown): AuthFailure {
  const failure = classifyClerkError(error);
  if (failure === 'unknown_email') return 'unknown_phone';
  if (failure === 'invalid_email') return 'invalid_phone';
  return failure;
}
const CODE_FIELD: ReadonlySet<AuthFailure> = new Set([
  'wrong_code',
  'expired_code',
  'too_many_tries',
]);

/**
 * The codes Clerk gives a passkey request the person plainly didn't go through with: a creation
 * sheet closed, a sign-in sheet closed where the SDK still says so apart, or a newer request taking
 * its place. Not a failure: nothing is said and nothing is counted.
 *
 * **`passkey_retrieval_failed` is not here.** clerk-js 6.44 rethrows every WebAuthn failure of a
 * sign-in, a closed sheet and a real failure alike (a passkey made for another domain), as that one
 * code; counting it as dismissed would hide the real failures. So a closed sign-in sheet says the
 * passkey line, worded to fit both (`passkey_failed`).
 */
const PASSKEY_DISMISSED: ReadonlySet<string> = new Set([
  'passkey_retrieval_cancelled',
  'passkey_registration_cancelled',
  'passkey_operation_aborted',
]);

/** Whether a passkey error is only the person changing their mind. */
export function isPasskeyDismissed(error: unknown): boolean {
  const code = clerkCode(error);
  return code !== undefined && PASSKEY_DISMISSED.has(code);
}

/**
 * A passkey sign-in's refusal, in passkey terms: the email path's words ("no account for that
 * email") would be wrong about a passkey, so only the waits keep their own line.
 */
export function classifyPasskeyError(error: unknown): AuthFailure {
  const failure = classifyClerkError(error);
  return failure === 'rate_limited' || failure === 'captcha' ? failure : 'passkey_failed';
}

/**
 * Why a trip to a provider couldn't start, in its own words where the email path has none: a code we
 * don't know is the trip not finishing, not the network (a thrown call is that, caught apart).
 */
export function classifySsoError(error: unknown): AuthFailure {
  const failure = classifyClerkError(error);
  return failure === 'unreachable' ? 'sso_failed' : failure;
}

/**
 * Whether a verified code ended in a sign-up transfer rather than a sign-in: the code was right and
 * no account has what it went to (`not_on_account`). The cards never ask for one, so it is a dead
 * end said as such, never a spinner and never "try again".
 */
export function endedInTransfer(
  verification: { status: string | null } | null | undefined,
): boolean {
  return verification?.status === 'transferable';
}

/** Every code in what Clerk returned: an API error's entries, a list of them, or the error's own. */
export function clerkCodes(error: unknown): string[] {
  const list: unknown[] = Array.isArray(error)
    ? error
    : typeof error === 'object' &&
        error !== null &&
        Array.isArray((error as { errors?: unknown }).errors)
      ? (error as { errors: unknown[] }).errors
      : [error];
  return list.map(clerkCode).filter((code): code is string => code !== undefined);
}

/** Where a failure is said: under the field it's about, or on its own line above the action. */
export function failurePlace(failure: AuthFailure): 'email' | 'code' | 'form' {
  if (EMAIL_FIELD.has(failure)) return 'email';
  if (CODE_FIELD.has(failure)) return 'code';
  return 'form';
}

/** Enough to be worth sending; Clerk has the last word. */
export function isPlausibleEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

/** How long before another code can be asked for, in seconds. */
export const RESEND_COOLDOWN_S = 30;

/** `24` → `0:24`. */
export function formatCooldown(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

const TICKET_PARAM = '__clerk_ticket';

/** The headless test path's sign-in token, if this URL carries one (`POST /v1/sign_in_tokens`). */
export function ticketFromSearch(search: string): string | null {
  return new URLSearchParams(search).get(TICKET_PARAM) || null;
}

/** The same URL without the token, which is single-use and shouldn't linger in history. */
export function withoutTicket(location: Pick<Location, 'pathname' | 'search' | 'hash'>): string {
  const params = new URLSearchParams(location.search);
  params.delete(TICKET_PARAM);
  const search = params.toString();
  return `${location.pathname}${search ? `?${search}` : ''}${location.hash}`;
}
