import { describe, expect, it } from 'vitest';
import {
  type AuthFailure,
  classifyClerkError,
  classifyPasskeyError,
  classifyPhoneError,
  classifySsoError,
  clerkCodes,
  endedInTransfer,
  FAILURE_COPY,
  failurePlace,
  failureWords,
  formatCooldown,
  isPasskeyDismissed,
  isPlausibleEmail,
  ticketFromSearch,
  FAILURE_COPY as WORDS,
  withoutTicket,
} from './authFlow';

const FAILURES = Object.keys(FAILURE_COPY) as AuthFailure[];

describe('classifyClerkError', () => {
  it.each([
    [{ errors: [{ code: 'form_identifier_not_found' }] }, 'unknown_email'],
    [{ errors: [{ code: 'form_identifier_exists' }] }, 'email_taken'],
    [{ errors: [{ code: 'form_code_incorrect' }] }, 'wrong_code'],
    [{ errors: [{ code: 'verification_expired' }] }, 'expired_code'],
    [{ errors: [{ code: 'verification_failed' }] }, 'too_many_tries'],
    [{ errors: [{ code: 'too_many_requests' }] }, 'rate_limited'],
    // No code went out (Clerk's send limit): the wrong-code line, true either way.
    [{ errors: [{ code: 'verification_not_sent' }] }, 'wrong_code'],
    [{ errors: [{ code: 'captcha_invalid' }] }, 'captcha'],
    [{ errors: [{ code: 'sign_up_mode_restricted' }] }, 'sign_ups_closed'],
    [{ code: 'sign_up_mode_restricted' }, 'sign_ups_closed'],
    [{ errors: [{ code: 'sign_up_restricted_waitlist' }] }, 'sign_ups_closed'],
    [{ code: 'sign_up_restricted_waitlist' }, 'sign_ups_closed'],
    [{ errors: [{ code: 'verification_already_verified' }] }, 'incomplete'],
    [{ code: 'form_param_format_invalid' }, 'invalid_email'],
    // Clerk's sign-up protection: a challenge not passed reads as the captcha's question.
    [{ errors: [{ code: 'protect_check_timed_out' }] }, 'captcha'],
    [{ code: 'device_blocked' }, 'captcha'],
    [{ code: 'signup_rate_limit_exceeded' }, 'rate_limited'],
  ] as const)('reads the code off %j', (error, failure) => {
    expect(classifyClerkError(error)).toBe(failure);
  });

  it.each([
    null,
    undefined,
    'form_code_incorrect',
    new Error('network'),
    { errors: [] },
    { errors: [null] },
    { errors: [{ code: 42 }] },
    { code: 'something_new' },
    // A blocked address or domain gets this too, so it can't say sign-ups are closed.
    { errors: [{ code: 'not_allowed_access' }] },
    // An inherited key is not a known code.
    { code: 'toString' },
  ])('calls anything else unreachable: %j', (error) => {
    expect(classifyClerkError(error)).toBe('unreachable');
  });

  it('never says anything an error carried: every outcome is a constant from the vocabulary', () => {
    const email = ['kate', 'example.com'].join('@');
    const codes = [...Object.keys(FAILURE_COPY), 'form_code_incorrect', 'x', '', email];
    for (const code of codes) {
      const failure = classifyClerkError({
        errors: [{ code, message: `${code} for ${email}`, meta: { emailAddress: email } }],
      });
      expect(FAILURES).toContain(failure);
      expect(FAILURE_COPY[failure]).not.toContain(email);
    }
  });
});

describe('failurePlace', () => {
  it('puts each failure under its field, or on its own line', () => {
    expect(failurePlace('unknown_email')).toBe('email');
    expect(failurePlace('email_taken')).toBe('email');
    expect(failurePlace('invalid_email')).toBe('email');
    expect(failurePlace('wrong_code')).toBe('code');
    expect(failurePlace('expired_code')).toBe('code');
    expect(failurePlace('too_many_tries')).toBe('code');
    // Closed sign-ups refuse the whole attempt, not the address typed.
    const ownLine: AuthFailure[] = [
      'rate_limited',
      'captcha',
      'sign_ups_closed',
      'incomplete',
      'ticket',
      'sso_failed',
      'passkey_failed',
      'unreachable',
    ];
    for (const f of ownLine) {
      expect(failurePlace(f)).toBe('form');
    }
  });
});

describe('the copy', () => {
  it('says nothing about the ice (D3) and words the wrong code for one that may never have been sent', () => {
    expect(FAILURE_COPY.wrong_code).toBe(
      'That code doesn’t match. Check it and try again, or send a new code.',
    );
    expect(FAILURE_COPY.sign_ups_closed).toBe(
      'Gli isn’t taking new accounts yet. If you already have one, sign in instead.',
    );
    for (const line of Object.values(FAILURE_COPY)) {
      expect(line).not.toMatch(/\bsafe\b|skateable|good to go|all clear/i);
    }
  });
});

describe('isPlausibleEmail', () => {
  it.each(['kate@example.com', '  kate.d+gli@mail.example.org  '])('takes %s', (email) => {
    expect(isPlausibleEmail(email)).toBe(true);
  });
  it.each(['', 'kate', 'kate@', 'kate@example', 'ka te@example.com', '@example.com'])(
    'waits on %j',
    (email) => {
      expect(isPlausibleEmail(email)).toBe(false);
    },
  );
});

describe('formatCooldown', () => {
  it('reads as a clock', () => {
    expect(formatCooldown(30)).toBe('0:30');
    expect(formatCooldown(4)).toBe('0:04');
    expect(formatCooldown(75)).toBe('1:15');
  });
});

describe('the sign-in token', () => {
  it('is read off the query, and absent when there is none or it is empty', () => {
    expect(ticketFromSearch('?__clerk_ticket=tok_1')).toBe('tok_1');
    expect(ticketFromSearch('?a=1&__clerk_ticket=tok_2')).toBe('tok_2');
    expect(ticketFromSearch('')).toBeNull();
    expect(ticketFromSearch('?__clerk_ticket=')).toBeNull();
  });

  it('is dropped from the URL, keeping everything else', () => {
    expect(withoutTicket({ pathname: '/sign-in', search: '?__clerk_ticket=t', hash: '' })).toBe(
      '/sign-in',
    );
    expect(
      withoutTicket({ pathname: '/sign-in', search: '?a=1&__clerk_ticket=t', hash: '#x' }),
    ).toBe('/sign-in?a=1#x');
  });
});

describe('passkey errors', () => {
  it('keeps a failed passkey sign-in a failure: the SDK says a closed sheet and a real failure alike', () => {
    expect(isPasskeyDismissed({ code: 'passkey_retrieval_failed' })).toBe(false);
  });

  it.each([
    'passkey_retrieval_cancelled',
    'passkey_registration_cancelled',
    'passkey_operation_aborted',
  ])('reads %s as the person closing the sheet, not a failure', (code) => {
    expect(isPasskeyDismissed({ code })).toBe(true);
    expect(isPasskeyDismissed({ errors: [{ code }] })).toBe(true);
  });

  it('reads anything else as a real refusal', () => {
    expect(isPasskeyDismissed({ code: 'passkey_not_supported' })).toBe(false);
    expect(isPasskeyDismissed(null)).toBe(false);
    expect(isPasskeyDismissed(new Error('x'))).toBe(false);
  });

  it('says a refusal in passkey words, keeping only the waits’ own lines', () => {
    expect(classifyPasskeyError({ code: 'form_identifier_not_found' })).toBe('passkey_failed');
    expect(classifyPasskeyError({ code: 'something_new' })).toBe('passkey_failed');
    expect(classifyPasskeyError({ errors: [{ code: 'too_many_requests' }] })).toBe('rate_limited');
    expect(classifyPasskeyError({ code: 'captcha_invalid' })).toBe('captcha');
  });
});

describe('clerkCodes', () => {
  it('collects every code, from a list, an API error or a bare one', () => {
    expect(clerkCodes([{ code: 'a' }, { code: 'b' }, null])).toEqual(['a', 'b']);
    expect(clerkCodes({ errors: [{ code: 'a' }, { code: 2 }] })).toEqual(['a']);
    expect(clerkCodes({ code: 'c' })).toEqual(['c']);
    expect(clerkCodes(null)).toEqual([]);
    expect(clerkCodes(undefined)).toEqual([]);
  });
});

describe('classifySsoError', () => {
  it('calls a code it doesn’t know the trip not finishing, and keeps the known ones', () => {
    expect(classifySsoError({ code: 'oauth_access_denied' })).toBe('sso_failed');
    expect(classifySsoError({ errors: [{ code: 'sign_up_mode_restricted' }] })).toBe(
      'sign_ups_closed',
    );
    expect(classifySsoError({ code: 'captcha_invalid' })).toBe('captcha');
  });
});

describe('a phone number’s refusals', () => {
  it('turns the email path’s identifier words into a number’s, and keeps the rest', () => {
    expect(classifyPhoneError({ code: 'form_identifier_not_found' })).toBe('unknown_phone');
    expect(classifyPhoneError({ code: 'form_param_format_invalid' })).toBe('invalid_phone');
    expect(classifyPhoneError({ code: 'too_many_requests' })).toBe('rate_limited');
    expect(failurePlace('unknown_phone')).toBe('email');
    expect(failurePlace('invalid_phone')).toBe('email');
  });

  it('says a right code to a number on no account in a number’s words, and every other failure as the email path does', () => {
    expect(failureWords('not_on_account', 'phone')).toMatch(/number isn’t on a Gli account/);
    expect(failureWords('not_on_account')).toBe(WORDS.not_on_account);
    expect(failureWords('wrong_code', 'phone')).toBe(WORDS.wrong_code);
    expect(failureWords('expired_code', 'phone')).toBe(WORDS.expired_code);
  });
});

describe('with Strict enumeration protection on (D475)', () => {
  /**
   * The words Clerk's Bulk level alone can bring about, not expected under Strict, and the one said
   * only after a right code has proved the address or number is the person's own.
   */
  const ABOUT_AN_ACCOUNT: ReadonlySet<string> = new Set([
    'unknown_email',
    'unknown_phone',
    'email_taken',
    'not_on_account',
  ]);

  it('says, in every other failure, nothing about whether an account exists or a code went out', () => {
    const claims =
      /\b(no|a|another) Gli account|on a Gli account|newest (email|text)|we sent|we(’ve)? texted/i;
    for (const [failure, words] of Object.entries(FAILURE_COPY)) {
      if (ABOUT_AN_ACCOUNT.has(failure)) continue;
      expect(words, failure).not.toMatch(claims);
      expect(failureWords(failure as keyof typeof FAILURE_COPY, 'phone'), failure).not.toMatch(
        claims,
      );
    }
  });

  it('calls a right code that ended in a sign-up transfer what it is, and nothing else one', () => {
    expect(endedInTransfer({ status: 'transferable' })).toBe(true);
    for (const status of ['verified', 'unverified', 'failed', 'expired', null]) {
      expect(endedInTransfer({ status })).toBe(false);
    }
    expect(endedInTransfer(null)).toBe(false);
    expect(endedInTransfer(undefined)).toBe(false);
    expect(failurePlace('not_on_account')).toBe('form');
  });
});
