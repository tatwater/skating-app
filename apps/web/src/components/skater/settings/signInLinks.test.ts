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
  holdsTheEmail,
  isClearableLeftover,
  LEFTOVER_CLOCK_SLACK_MS,
  type LinkOutcome,
  linkedSocialSignIns,
  linkWords,
  ownTripLinkId,
  type PrimaryEmailLike,
  returnOutcome,
  signInLinks,
  TRIP_TTL_MS,
  takeTrip,
  withoutConnecting,
  writeTrip,
} from './signInLinks';

const verified = { status: 'verified' };
const link = (
  provider: string,
  emailAddress: string,
  verification: ExternalAccountLike['verification'] = verified,
  id = `ea_${provider}`,
): ExternalAccountLike => ({ id, provider, emailAddress, verification });
const primary = (emailAddress: string, more: Partial<PrimaryEmailLike> = {}): PrimaryEmailLike => ({
  id: 'idn_primary',
  emailAddress,
  ...more,
});
const coded = (...codes: string[]) => ({ errors: codes.map((code) => ({ code })) });

describe('signInLinks', () => {
  it('lists every provider on the cards, in their order, connected or not', () => {
    expect(signInLinks([link('apple', 'k@icloud.com')], primary('kate@example.com'))).toEqual([
      {
        provider: 'google',
        name: 'Google',
        connected: false,
        accountId: null,
        address: null,
        canDisconnect: false,
        keptForEmail: false,
      },
      {
        provider: 'apple',
        name: 'Apple',
        connected: true,
        accountId: 'ea_apple',
        address: 'k@icloud.com',
        canDisconnect: true,
        keptForEmail: false,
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
    const [, apple] = signInLinks(
      [link('apple', 'x9q2@privaterelay.appleid.com')],
      primary('k@e.com'),
    );
    expect(apple?.address).toBe(HIDDEN_APPLE_ADDRESS);
  });

  it('offers no disconnect at all on an account with no email, where a link may be the last way in', () => {
    const links = signInLinks([link('google', 'k@gmail.com'), link('apple', 'k@icloud.com')], null);
    expect(links.map((l) => [l.connected, l.canDisconnect, l.keptForEmail])).toEqual([
      [true, false, false],
      [true, false, false],
    ]);
  });

  it('offers a link with no address its disconnect when the email isn’t its', () => {
    const [google] = signInLinks([link('google', '')], primary('kate@example.com'));
    expect(google).toMatchObject({ address: null, canDisconnect: true });
  });
});

describe('isClearableLeftover: never another tab’s trip still under way', () => {
  const NOW = 1_800_000_000_000;
  const clears = (verification: ExternalAccountLike['verification'], own: string | null = null) =>
    isClearableLeftover({ id: 'ea_1', verification }, own, NOW);

  it('clears failed and expired links, and never a verified one, one with no verification, or an unknown status', () => {
    expect(clears({ status: 'failed' })).toBe(true);
    expect(clears({ status: 'expired' })).toBe(true);
    expect(clears({ status: 'verified' })).toBe(false);
    expect(clears({ status: 'transferable' })).toBe(false);
    expect(clears({ status: null })).toBe(false);
    expect(clears(null)).toBe(false);
    expect(isClearableLeftover({ id: 'ea_1' }, 'ea_1', NOW)).toBe(false);
  });

  it('leaves an unverified link that hasn’t expired, or says no expiry: another tab’s consent page may be open', () => {
    expect(clears({ status: 'unverified', expireAt: new Date(NOW + 600_000) })).toBe(false);
    expect(clears({ status: 'unverified', expireAt: null })).toBe(false);
    expect(clears({ status: 'unverified' })).toBe(false);
    expect(clears({ status: 'unverified', expireAt: Number.NaN })).toBe(false);
  });

  it('clears an unverified link past its expiry and the clock’s slack, as a date or a number', () => {
    const past = NOW - LEFTOVER_CLOCK_SLACK_MS;
    expect(clears({ status: 'unverified', expireAt: new Date(past) })).toBe(true);
    expect(clears({ status: 'unverified', expireAt: past })).toBe(true);
    // Inside the slack it may only be this browser's clock running fast: left.
    expect(clears({ status: 'unverified', expireAt: new Date(past + 1) })).toBe(false);
  });

  it('clears this tab’s own earlier trip, unexpired or not, and only that link', () => {
    const live = { status: 'unverified', expireAt: new Date(NOW + 600_000) };
    expect(clears(live, 'ea_1')).toBe(true);
    expect(clears(live, 'ea_2')).toBe(false);
    expect(clears({ status: 'verified' }, 'ea_1')).toBe(false);
  });
});

describe('holdsTheEmail: the link the account’s email belongs to stays', () => {
  it('trusts Clerk’s linkedTo, even when the provider has renamed the address', () => {
    const google = { ...link('google', 'kate.renamed@gmail.com'), identificationId: 'idn_g' };
    const email = primary('kate@gmail.com', { linkedTo: [{ id: 'idn_g', type: 'oauth_google' }] });
    expect(holdsTheEmail(google, email)).toBe(true);
    expect(signInLinks([google], email)[0]).toMatchObject({
      canDisconnect: false,
      keptForEmail: true,
    });
  });

  it('reads linkedTo by the link’s own id too', () => {
    expect(
      holdsTheEmail(link('apple', 'a@b.c'), primary('z@y.x', { linkedTo: [{ id: 'ea_apple' }] })),
    ).toBe(true);
  });

  it('holds a link with no address whose identification is the email', () => {
    const apple = { ...link('apple', ''), identificationId: 'idn_primary' };
    expect(holdsTheEmail(apple, primary('x@privaterelay.appleid.com', { linkedTo: [] }))).toBe(
      true,
    );
  });

  it('falls back to the addresses matching, in any case', () => {
    expect(holdsTheEmail(link('google', 'Kate@Gmail.com '), primary('kate@gmail.com'))).toBe(true);
    expect(
      holdsTheEmail(link('google', 'Kate@Gmail.com'), primary('kate@gmail.com', { linkedTo: [] })),
    ).toBe(true);
  });

  it('lets any other link go', () => {
    const google = { ...link('google', 'k@gmail.com'), identificationId: 'idn_g' };
    expect(holdsTheEmail(google, primary('kate@example.com', { linkedTo: [] }))).toBe(false);
    expect(holdsTheEmail(link('google', ''), primary('kate@example.com'))).toBe(false);
    expect(holdsTheEmail(google, null)).toBe(false);
  });
});

describe('linkedSocialSignIns', () => {
  it('names the connected rows, in the cards’ order: what the email’s line says', () => {
    const links = signInLinks([link('apple', 'a@b.c'), link('google', 'a@b.c')], null);
    expect(linkedSocialSignIns(links)).toEqual(['Google', 'Apple']);
    expect(linkedSocialSignIns(signInLinks(undefined, null))).toEqual([]);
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

  it('reads this trip’s link alone', () => {
    const accounts = [
      link(
        'google',
        'k@gmail.com',
        { status: 'unverified', error: coded('external_account_exists') },
        'ea_old',
      ),
      link('google', 'k@gmail.com', verified, 'ea_new'),
    ];
    expect(returnOutcome(accounts, 'ea_new')).toBe('connected');
    expect(returnOutcome(accounts, 'ea_gone')).toBe('refused');
    expect(returnOutcome(undefined, 'ea_new')).toBe('refused');
  });

  it('tells a linked provider account from a taken address, and a backing out from a refusal', () => {
    const failed = (error: unknown) =>
      returnOutcome([link('google', 'k@gmail.com', { status: 'unverified', error })], 'ea_google');
    expect(failed(coded('external_account_exists'))).toBe('taken');
    expect(failed(coded('oauth_account_already_connected'))).toBe('taken');
    expect(failed(coded('identification_exists'))).toBe('email_taken');
    expect(failed(coded('form_identifier_exists'))).toBe('email_taken');
    expect(failed(coded('oauth_access_denied'))).toBe('backed_out');
    expect(failed({ code: 'oauth_access_denied' })).toBe('backed_out');
    expect(failed(coded('oauth_token_exchange_error'))).toBe('refused');
    expect(failed(null)).toBe('refused');
  });
});

describe('the trip', () => {
  const memory = () => {
    const items = new Map<string, string>();
    return {
      getItem: (k: string) => items.get(k) ?? null,
      setItem: (k: string, v: string) => void items.set(k, v),
      removeItem: (k: string) => void items.delete(k),
      size: () => items.size,
    } as unknown as Storage & { size: () => number };
  };
  const NOW = 1_800_000_000_000;

  it('gives back its link once, then nothing', () => {
    const store = memory();
    writeTrip({ provider: 'google', linkId: 'ea_1', at: NOW }, store);
    expect(takeTrip('google', NOW + 1000, store)).toEqual({
      provider: 'google',
      linkId: 'ea_1',
      at: NOW,
    });
    expect(takeTrip('google', NOW + 1000, store)).toBeNull();
  });

  it('ignores, and clears, a trip that is another provider’s, stale, from the future, or garbled', () => {
    const cases: [string, number][] = [
      [JSON.stringify({ provider: 'apple', linkId: 'ea_1', at: NOW }), NOW],
      [JSON.stringify({ provider: 'google', linkId: 'ea_1', at: NOW }), NOW + TRIP_TTL_MS + 1],
      [JSON.stringify({ provider: 'google', linkId: 'ea_1', at: NOW }), NOW - 1],
      [JSON.stringify({ provider: 'google', linkId: '', at: NOW }), NOW],
      ['{not json', NOW],
    ];
    for (const [raw, now] of cases) {
      const store = memory();
      store.setItem('gli.connectTrip', raw);
      expect(takeTrip('google', now, store), raw).toBeNull();
      expect(store.size()).toBe(0);
    }
  });

  it('keeps a trip right up to its window', () => {
    const store = memory();
    writeTrip({ provider: 'apple', linkId: 'ea_2', at: NOW }, store);
    expect(takeTrip('apple', NOW + TRIP_TTL_MS, store)?.linkId).toBe('ea_2');
  });

  it('names this tab’s trip’s link for its provider, whatever its age, and leaves the trip in place', () => {
    const store = memory();
    writeTrip({ provider: 'google', linkId: 'ea_1', at: NOW - 10 * TRIP_TTL_MS }, store);
    expect(ownTripLinkId('google', store)).toBe('ea_1');
    expect(ownTripLinkId('apple', store)).toBeNull();
    expect(store.size()).toBe(1);
    for (const raw of ['{not json', JSON.stringify({ provider: 'google', linkId: '' })]) {
      store.setItem('gli.connectTrip', raw);
      expect(ownTripLinkId('google', store), raw).toBeNull();
    }
    expect(ownTripLinkId('google', memory())).toBeNull();
  });

  it('says nothing, and throws nothing, without storage', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => undefined,
    } as unknown as Storage;
    expect(() => writeTrip({ provider: 'google', linkId: 'ea_1', at: NOW }, broken)).not.toThrow();
    expect(takeTrip('google', NOW, broken)).toBeNull();
    expect(takeTrip('google', NOW, null)).toBeNull();
    expect(ownTripLinkId('google', broken)).toBeNull();
    expect(ownTripLinkId('google', null)).toBeNull();
  });
});

describe('callOutcome', () => {
  it('tells the network from Clerk’s limit, and never says “taken” before a trip', () => {
    expect(callOutcome(new TypeError('Failed to fetch'), 'not_started')).toBe('unreachable');
    expect(callOutcome(coded('too_many_requests'), 'not_started')).toBe('rate_limited');
    expect(callOutcome(coded('external_account_exists'), 'not_started')).toBe('not_started');
    expect(callOutcome(coded('form_identifier_exists'), 'disconnect_failed')).toBe(
      'disconnect_failed',
    );
    expect(callOutcome(coded('anything_else'), 'disconnect_failed')).toBe('disconnect_failed');
  });
});

describe('the words', () => {
  const OUTCOMES: readonly LinkOutcome[] = [
    'connected',
    'taken',
    'email_taken',
    'backed_out',
    'refused',
    'not_started',
    'rate_limited',
    'unreachable',
    'disconnect_failed',
  ];
  /** Said only on the way back, after the person signed in to that provider account. */
  const AFTER_THE_TRIP: ReadonlySet<LinkOutcome> = new Set(['taken', 'email_taken']);

  it('has a line for every outcome, naming the provider where it can', () => {
    for (const outcome of OUTCOMES) {
      const words = linkWords(outcome, 'Google');
      expect(words.length).toBeGreaterThan(10);
      if (!['rate_limited', 'unreachable'].includes(outcome)) expect(words).toContain('Google');
    }
    expect(disconnectedWords('Apple')).toContain('Apple');
  });

  it('says two different facts in two lines', () => {
    expect(linkWords('taken', 'Google')).not.toBe(linkWords('email_taken', 'Google'));
  });

  /**
   * Strict enumeration protection (D475): nothing here says anything about an address the person
   * hasn't proved. Only the two lines for after the trip speak of another account.
   */
  it('speaks of another account only in the lines for after the trip', () => {
    for (const outcome of OUTCOMES) {
      const words = linkWords(outcome, 'Google');
      if (AFTER_THE_TRIP.has(outcome)) expect(words).toMatch(ACCOUNT_CLAIM);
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
