import { ACCOUNT_CLAIM } from '@skating/core';
import { describe, expect, it } from 'vitest';
import { ANALYTICS_ENUMS } from '@/lib/analytics';
import { SOCIAL_PROVIDERS } from '../auth/socialProviders';
import {
  CONNECTING_PARAM,
  callOutcome,
  connectingFrom,
  connectReturnUrl,
  disconnectedWords,
  type ExternalAccountLike,
  HIDDEN_APPLE_ADDRESS,
  type LinkOutcome,
  linkedSocialSignIns,
  linkWords,
  returnOutcome,
  signInLinks,
  withoutConnecting,
} from './signInLinks';

const verified = { status: 'verified' };
const link = (
  provider: string,
  emailAddress: string,
  verification: ExternalAccountLike['verification'] = verified,
  id = `ea_${provider}`,
): ExternalAccountLike => ({ id, provider, emailAddress, verification });
const coded = (...codes: string[]) => ({ errors: codes.map((code) => ({ code })) });

describe('signInLinks', () => {
  it('lists every provider on the cards, in their order, connected or not', () => {
    expect(signInLinks([link('apple', 'k@icloud.com')], 'kate@example.com')).toEqual([
      {
        provider: 'google',
        name: 'Google',
        connected: false,
        accountId: null,
        address: null,
        canDisconnect: false,
      },
      {
        provider: 'apple',
        name: 'Apple',
        connected: true,
        accountId: 'ea_apple',
        address: 'k@icloud.com',
        canDisconnect: true,
      },
    ]);
    expect(signInLinks(undefined, null).map((l) => l.connected)).toEqual([false, false]);
  });

  it('counts only a verified link, and nothing the cards don’t offer', () => {
    const links = signInLinks(
      [
        link('google', 'k@gmail.com', { status: 'unverified' }),
        link('apple', 'k@icloud.com', null),
        link('microsoft', 'k@outlook.com'),
      ],
      null,
    );
    expect(links.every((l) => !l.connected)).toBe(true);
  });

  it('says a relay address in words, never the address Apple made up', () => {
    const [, apple] = signInLinks([link('apple', 'x9q2@privaterelay.appleid.com')], 'k@e.com');
    expect(apple?.address).toBe(HIDDEN_APPLE_ADDRESS);
  });

  it('keeps the link whose address is the account’s own email, in any case', () => {
    const [google] = signInLinks([link('google', 'Kate@Gmail.com ')], 'kate@gmail.com');
    expect(google?.canDisconnect).toBe(false);
    const [, apple] = signInLinks(
      [link('apple', 'x@privaterelay.appleid.com')],
      'x@privaterelay.appleid.com',
    );
    expect(apple?.canDisconnect).toBe(false);
  });

  it('offers a link with no address its disconnect', () => {
    const [google] = signInLinks([link('google', '')], 'kate@example.com');
    expect(google).toMatchObject({ address: null, canDisconnect: true });
  });
});

describe('linkedSocialSignIns', () => {
  it('names the verified links, in the cards’ order: what the email’s line says', () => {
    expect(linkedSocialSignIns([link('apple', 'a@b.c'), link('google', 'a@b.c')])).toEqual([
      'Google',
      'Apple',
    ]);
    expect(linkedSocialSignIns([link('google', 'a@b.c', { status: 'unverified' })])).toEqual([]);
    expect(linkedSocialSignIns(undefined)).toEqual([]);
  });
});

describe('the way back', () => {
  it('comes back to Settings › Account naming only the provider', () => {
    const url = connectReturnUrl('apple', 'https://skate.report');
    expect(url).toBe(`https://skate.report/settings/account?${CONNECTING_PARAM}=apple`);
    expect(connectingFrom(new URL(url).search)).toBe('apple');
  });

  it('reads only a provider it offers', () => {
    expect(connectingFrom('?connecting=microsoft')).toBeNull();
    expect(connectingFrom('?connecting=')).toBeNull();
    expect(connectingFrom('')).toBeNull();
  });

  it('takes the marker off and keeps the rest', () => {
    expect(withoutConnecting('?connecting=google')).toBe('');
    expect(withoutConnecting('?a=1&connecting=google')).toBe('?a=1');
  });

  it('reads how the trip ended off the links Clerk now holds', () => {
    expect(returnOutcome([link('google', 'k@gmail.com')], 'google')).toBe('connected');
    const failed = (error: unknown) =>
      returnOutcome([link('google', 'k@gmail.com', { status: 'unverified', error })], 'google');
    expect(failed(coded('external_account_exists'))).toBe('taken');
    expect(failed(coded('oauth_account_already_connected'))).toBe('taken');
    expect(failed(coded('form_identifier_exists'))).toBe('taken');
    expect(failed(coded('oauth_access_denied'))).toBe('backed_out');
    expect(failed({ code: 'oauth_access_denied' })).toBe('backed_out');
    expect(failed(coded('oauth_token_exchange_error'))).toBe('refused');
    expect(failed(null)).toBe('refused');
    expect(returnOutcome([], 'google')).toBe('refused');
    expect(returnOutcome(undefined, 'apple')).toBe('refused');
  });

  it('says connected when a verified link sits beside a failed retry', () => {
    expect(
      returnOutcome(
        [
          link('google', 'k@gmail.com'),
          link('google', 'k@gmail.com', { status: 'unverified', error: coded('x') }, 'ea_2'),
        ],
        'google',
      ),
    ).toBe('connected');
  });

  it('reads only the provider it went to', () => {
    expect(returnOutcome([link('apple', 'a@b.c')], 'google')).toBe('refused');
  });
});

describe('callOutcome', () => {
  it('tells the network from Clerk’s limit and its other refusals', () => {
    expect(callOutcome(new TypeError('Failed to fetch'), 'not_started')).toBe('unreachable');
    expect(callOutcome(coded('too_many_requests'), 'not_started')).toBe('rate_limited');
    expect(callOutcome(coded('external_account_exists'), 'not_started')).toBe('taken');
    expect(callOutcome(coded('anything_else'), 'disconnect_failed')).toBe('disconnect_failed');
  });
});

describe('the words', () => {
  const OUTCOMES: readonly LinkOutcome[] = [
    'connected',
    'taken',
    'backed_out',
    'refused',
    'not_started',
    'rate_limited',
    'unreachable',
    'disconnect_failed',
  ];

  it('has a line for every outcome, naming the provider where it can', () => {
    for (const outcome of OUTCOMES) {
      const words = linkWords(outcome, 'Google');
      expect(words.length).toBeGreaterThan(10);
      if (!['rate_limited', 'unreachable'].includes(outcome)) expect(words).toContain('Google');
    }
    expect(disconnectedWords('Apple')).toContain('Apple');
  });

  /**
   * Strict enumeration protection (D475): nothing here says anything about an address the person
   * hasn't proved. Only `taken` speaks of another account, and only after the person signed in to
   * that provider account on its own page.
   */
  it('speaks of another account only in the line for after the trip', () => {
    for (const outcome of OUTCOMES) {
      const words = linkWords(outcome, 'Google');
      if (outcome === 'taken') expect(words).toMatch(ACCOUNT_CLAIM);
      else expect(words, outcome).not.toMatch(ACCOUNT_CLAIM);
    }
    expect(disconnectedWords('Google')).not.toMatch(ACCOUNT_CLAIM);
  });
});

describe('the analytics provider list', () => {
  it('is the cards’ list, so an event never names a provider Settings can’t connect', () => {
    expect([...ANALYTICS_ENUMS.sign_in_provider]).toEqual(SOCIAL_PROVIDERS.map((p) => p.id));
  });
});
