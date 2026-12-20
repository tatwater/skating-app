import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { lastUsedWay } from './lastUsed';
import { SOCIAL_PROVIDERS } from './socialProviders';

describe('lastUsedWay', () => {
  it.each([
    ['oauth_google', 'google'],
    ['oauth_apple', 'apple'],
    ['passkey', 'passkey'],
    ['email_code', 'email_code'],
    ['email_address', 'email_code'],
    ['phone_code', 'phone_code'],
  ])('reads Clerk’s %s as the cards’ %s', (strategy, way) => {
    expect(lastUsedWay(strategy)).toBe(way);
  });

  it.each([
    null,
    undefined,
    '',
    'oauth_microsoft',
    'oauth_custom_strava',
    'password',
    'email_link',
    'username',
    'web3_metamask_signature',
    'OAUTH_GOOGLE',
    'toString',
    '__proto__',
    42,
    { strategy: 'oauth_google' },
  ])('marks nothing for %s: a way the cards don’t offer, or a value it doesn’t know', (value) => {
    expect(lastUsedWay(value)).toBeNull();
  });

  it('never trusts a value off its list', () => {
    const listed = new Set([
      'oauth_google',
      'oauth_apple',
      'passkey',
      'email_code',
      'email_address',
      'phone_code',
    ]);
    fc.assert(
      fc.property(
        fc.string().filter((s) => !listed.has(s)),
        (s) => lastUsedWay(s) === null,
      ),
    );
  });
});

describe('the providers’ marks', () => {
  it('come from the cards’ one list, so a provider added there is marked too', () => {
    for (const provider of SOCIAL_PROVIDERS) {
      expect(lastUsedWay(provider.strategy)).toBe(provider.id);
    }
  });
});
