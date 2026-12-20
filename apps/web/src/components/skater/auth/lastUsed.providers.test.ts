import { describe, expect, it, vi } from 'vitest';

// The cards' list with a third provider, as adding one to `SOCIAL_PROVIDERS` would make it.
vi.mock('./socialProviders', () => ({
  SOCIAL_PROVIDERS: [
    { id: 'google', strategy: 'oauth_google' },
    { id: 'apple', strategy: 'oauth_apple' },
    { id: 'strava', strategy: 'oauth_custom_strava' },
  ],
}));

const { lastUsedWay } = await import('./lastUsed');

describe('a provider added to the cards’ list', () => {
  it('gets its mark with no change here', () => {
    expect(lastUsedWay('oauth_custom_strava')).toBe('strava');
    expect(lastUsedWay('oauth_google')).toBe('google');
  });
});
